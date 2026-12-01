import Foundation
import PassKit

/// Puts a quest's coupon in Apple Wallet. The pass server (PassServer in this repo) makes a pass
/// for this iPhone with its own code, which shop staff scan and redeem once. Adding a pass needs
/// no entitlement; only the server holds the Pass Type ID certificate.
@MainActor
enum WalletPass {
    /// The deployed pass server, such as https://logan-quests-passes.vercel.app (no trailing
    /// slash). While it's nil, the Add to Apple Wallet button stays hidden.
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

    static var isAvailable: Bool {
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

    /// Asks the pass server for this install's coupon pass.
    static func fetch(_ coupon: Coupon, for quest: Quest) async throws -> PKPass {
        guard let server else { throw Failure(errorDescription: "Wallet coupons aren't set up yet.") }
        var request = URLRequest(url: server.appending(path: "passes"))
        request.httpMethod = "POST"
        request.timeoutInterval = 20
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        // The server checks the coupon matches its own copy before signing anything.
        request.httpBody = try JSONEncoder().encode([
            "questId": quest.id,
            "installId": installID,
            "business": coupon.business,
            "offer": coupon.offer,
            "lastDay": coupon.lastDayISO,
        ])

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
}

extension Coupon {
    /// "2026-12-31", the last day in Logan, as the pass server writes it.
    var lastDayISO: String {
        let day = Coupon.logan.dateComponents([.year, .month, .day], from: lastDay)
        return String(format: "%04d-%02d-%02d", day.year ?? 0, day.month ?? 0, day.day ?? 0)
    }
}

#if DEBUG
extension DebugScreen {
    /// Debug builds only (-LQSampleCoupon YES): the prize box holds `Prize.sample` instead of the
    /// quest's own prize, for trying the Wallet button before any business has signed on.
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
