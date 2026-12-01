import Foundation
import PassKit

/// The coupon server (PassServer in this repo). When a prize box holds a coupon, the server gives
/// this install its own copy with a one-time code. The player shows the code's QR code at the
/// counter, on screen or in Apple Wallet, and staff scan it and redeem it once. That's also how
/// the shop's redemptions get counted.
///
/// Adding a pass needs no entitlement; only the server holds the Pass Type ID certificate.
@MainActor
enum CouponServer {
    /// The deployed server, such as https://logan-quests-passes.vercel.app (no trailing slash).
    /// While it's nil, coupons show without a code, the way they did before.
    static let productionServer: URL? = nil

    static var server: URL? {
        #if DEBUG
        // Debug builds only: -LQPassServer http://127.0.0.1:3000 points at PassServer's `npm run dev`.
        if let text = UserDefaults.standard.string(forKey: "LQPassServer"), let url = URL(string: text) {
            return url
        }
        #endif
        return productionServer
    }

    static var canAddToWallet: Bool {
        server != nil && PKAddPassesViewController.canAddPasses()
    }

    /// A random ID for this install, so asking again gets the same coupon rather than another.
    /// It's in the keychain, which keeps it if the app is deleted and downloaded again.
    static var installID: String {
        let key = "walletInstallID"
        if let id = Keychain.standard.string(forKey: key) { return id }
        let id = UUID().uuidString
        Keychain.standard.set(id, forKey: key)
        return id
    }

    struct Failure: LocalizedError {
        let errorDescription: String?
    }

    /// This install's copy of a coupon.
    struct Code: Codable, Equatable {
        /// 12 characters, like "8EPHH04H1978". Staff can type it if the QR code won't scan.
        let code: String
        /// What the QR code holds: the staff page for this coupon.
        let redeemUrl: URL
        /// "ready", "used" or "expired"
        let state: String
        let redeemedAt: Date?

        var isUsed: Bool { state == "used" }

        /// "8EPH H04H 1978"
        var spacedCode: String {
            stride(from: 0, to: code.count, by: 4).map { start in
                let from = code.index(code.startIndex, offsetBy: start)
                return String(code[from..<code.index(from, offsetBy: min(4, code.count - start))])
            }.joined(separator: " ")
        }
    }

    /// Gets (or makes) this install's code for the coupon. The last one is saved, so it shows
    /// straight away next time, even offline.
    static func code(for coupon: Coupon, in quest: Quest) async throws -> Code {
        let data = try await post("coupons", coupon: coupon, quest: quest)
        let code = try decoder.decode(Code.self, from: data)
        save(code, for: coupon, in: quest)
        return code
    }

    /// The saved code, if this install already has one for this coupon.
    static func savedCode(for coupon: Coupon, in quest: Quest) -> Code? {
        guard let data = UserDefaults.standard.data(forKey: savedKey(coupon, quest)) else { return nil }
        return try? decoder.decode(Code.self, from: data)
    }

    /// Asks whether the code has been used yet.
    static func refresh(_ code: Code, for coupon: Coupon, in quest: Quest) async throws -> Code {
        guard let server else { throw Failure(errorDescription: "Coupons aren't set up yet.") }
        var request = URLRequest(url: server.appending(path: "coupons/\(code.code)"))
        request.timeoutInterval = 20
        request.setValue(installID, forHTTPHeaderField: "X-Install-Id")
        let data = try await send(request)
        let fresh = try decoder.decode(Code.self, from: data)
        save(fresh, for: coupon, in: quest)
        return fresh
    }

    /// This install's coupon as an Apple Wallet pass. Same code as `code(for:in:)`.
    static func pass(for coupon: Coupon, in quest: Quest) async throws -> PKPass {
        let data = try await post("passes", coupon: coupon, quest: quest)
        do {
            return try PKPass(data: data)
        } catch {
            #if DEBUG
            // Debug builds name the reason, such as a signature Wallet doesn't trust.
            let error = error as NSError
            throw Failure(errorDescription: "Wallet couldn't read the coupon. (\(error.domain) \(error.code): \(error.localizedDescription))")
            #else
            throw Failure(errorDescription: "Wallet couldn't read the coupon. Try again later.")
            #endif
        }
    }

    // MARK: - Requests

    private static func post(_ path: String, coupon: Coupon, quest: Quest) async throws -> Data {
        guard let server else { throw Failure(errorDescription: "Coupons aren't set up yet.") }
        var request = URLRequest(url: server.appending(path: path))
        request.httpMethod = "POST"
        request.timeoutInterval = 20
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        // The server checks the coupon matches its own copy before giving out anything.
        request.httpBody = try JSONEncoder().encode([
            "questId": quest.id,
            "installId": installID,
            "business": coupon.business,
            "offer": coupon.offer,
            "lastDay": coupon.lastDayISO,
        ])
        return try await send(request)
    }

    private static func send(_ request: URLRequest) async throws -> Data {
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await URLSession.shared.data(for: request)
        } catch {
            throw Failure(errorDescription: "Couldn't reach the coupon server. Check your connection and try again.")
        }
        guard (response as? HTTPURLResponse)?.statusCode == 200 else {
            struct ErrorBody: Decodable { let error: String }
            let message = (try? JSONDecoder().decode(ErrorBody.self, from: data))?.error
            throw Failure(errorDescription: message ?? "The coupon server had a problem. Try again later.")
        }
        return data
    }

    private static let decoder: JSONDecoder = {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .custom { decoder in
            let text = try decoder.singleValueContainer().decode(String.self)
            let precise = ISO8601DateFormatter()
            precise.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            if let date = precise.date(from: text) ?? ISO8601DateFormatter().date(from: text) { return date }
            throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "Not a date: \(text)"))
        }
        return decoder
    }()

    /// Keyed by the coupon's wording too, so a new offer gets a new code.
    private static func savedKey(_ coupon: Coupon, _ quest: Quest) -> String {
        "couponCode|\(quest.id)|\(coupon.business)|\(coupon.offer)|\(coupon.lastDayISO)"
    }

    private static func save(_ code: Code, for coupon: Coupon, in quest: Quest) {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        UserDefaults.standard.set(try? encoder.encode(code), forKey: savedKey(coupon, quest))
    }
}

extension Coupon {
    /// "2026-12-31", the last day in Logan, as the coupon server writes it.
    var lastDayISO: String {
        let day = Coupon.logan.dateComponents([.year, .month, .day], from: lastDay)
        return String(format: "%04d-%02d-%02d", day.year ?? 0, day.month ?? 0, day.day ?? 0)
    }
}

#if DEBUG
extension DebugScreen {
    /// Debug builds only (-LQSampleCoupon YES): the prize box holds `Prize.sample` instead of the
    /// quest's own prize, for trying coupon codes before any business has signed on.
    static var sampleCoupon: Bool { UserDefaults.standard.bool(forKey: "LQSampleCoupon") }
    /// Debug builds only (-LQTapWallet YES): the Add to Apple Wallet button presses itself once
    /// it appears, for screenshots of what comes next.
    static var tapWallet: Bool { UserDefaults.standard.bool(forKey: "LQTapWallet") }
}

extension Prize {
    /// A made-up coupon, never shown outside debug builds. PassServer/dev.js has the same one.
    static let sample = Prize(
        title: "Sample Shop coupon",
        detail: "A made-up coupon for testing. Not a real offer.",
        item: .coupon(Coupon(
            business: "Sample Shop",
            offer: "Sample offer",
            terms: "One per person. Not a real coupon.",
            goodThrough: DateComponents(year: 2027, month: 12, day: 31)
        ))
    )
}
#endif
