import CoreImage.CIFilterBuiltins
import SwiftUI

/// Under an opened coupon: this install's QR code to show at the counter, and Add to Apple
/// Wallet to keep it there too. Staff scan either one and redeem it once.
struct CouponRedeemSection: View {
    let coupon: Coupon
    let quest: Quest

    @Environment(\.scenePhase) private var scenePhase
    @State private var code: CouponServer.Code?
    @State private var failure: String?
    @State private var isLoading = false

    var body: some View {
        VStack(spacing: 18) {
            card
            if CouponServer.canAddToWallet, code?.isUsed != true {
                AddToWalletButton(coupon: coupon, quest: quest)
            }
        }
        .task { await load() }
        // Back from the counter: see whether it was just redeemed.
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { Task { await load() } }
        }
    }

    @ViewBuilder
    private var card: some View {
        VStack(spacing: 12) {
            if let code {
                Text(code.isUsed ? "Used" : "Show this at the counter")
                    .font(.headline)
                QRCodeImage(text: code.redeemUrl.absoluteString)
                    .frame(width: 180, height: 180)
                    .opacity(code.isUsed ? 0.15 : 1)
                    .overlay {
                        if code.isUsed {
                            Image(systemName: "checkmark.seal.fill")
                                .font(.system(size: 64))
                                .foregroundStyle(Color.questNavy)
                        }
                    }
                    .accessibilityLabel(code.isUsed ? "Coupon already used" : "Coupon QR code")
                Text(code.spacedCode)
                    .font(.system(.title3, design: .monospaced).weight(.semibold))
                    .textSelection(.enabled)
                    .accessibilityLabel("Code \(code.code.map(String.init).joined(separator: " "))")
                Text(caption(for: code))
                    .font(.footnote)
                    .foregroundStyle(Color.questNavy.opacity(0.7))
            } else if let failure {
                Text(failure)
                    .font(.subheadline)
                // The card's navy text would otherwise hide the label on the navy button.
                Button { Task { await load() } } label: {
                    Text("Try Again").foregroundStyle(Color.questCream)
                }
                    .buttonStyle(.borderedProminent)
                    .tint(Color.questNavy)
            } else {
                ProgressView()
                    .tint(Color.questNavy)
                    .frame(height: 120)
                    .accessibilityLabel("Getting your coupon code")
            }
        }
        .multilineTextAlignment(.center)
        .foregroundStyle(Color.questNavy)
        .padding(20)
        .frame(maxWidth: 340)
        .background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(Color.questCream))
        .shadow(color: .black.opacity(0.3), radius: 12, y: 6)
    }

    private func caption(for code: CouponServer.Code) -> String {
        if code.isUsed, let at = code.redeemedAt {
            return "Redeemed at \(coupon.business) on \(at.formatted(date: .abbreviated, time: .shortened))."
        }
        return "Staff at \(coupon.business) scan it to give you your reward. It works once."
    }

    private func load() async {
        guard !isLoading else { return }
        isLoading = true
        defer { isLoading = false }
        if code == nil { code = CouponServer.savedCode(for: coupon, in: quest) }
        do {
            // Always ask: the server returns the same code, now marked used if a shop redeemed
            // it, or a fresh one if the quest's coupon has moved to a new campaign.
            code = try await CouponServer.code(for: coupon, in: quest)
            failure = nil
        } catch {
            // A saved code still works offline; only say something when there's nothing to show.
            if code == nil { failure = error.localizedDescription }
        }
    }
}

/// A crisp QR code, drawn with Core Image.
private struct QRCodeImage: View {
    let text: String

    var body: some View {
        if let image = Self.render(text) {
            Image(decorative: image, scale: 1)
                .interpolation(.none)
                .resizable()
                .scaledToFit()
        } else {
            Color.clear
        }
    }

    private static func render(_ text: String) -> CGImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        filter.correctionLevel = "M"
        guard let output = filter.outputImage else { return nil }
        return CIContext().createCGImage(output, from: output.extent)
    }
}
