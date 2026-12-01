import PassKit
import SwiftUI

/// Apple's Add to Apple Wallet button under an opened coupon. A tap fetches this install's pass
/// from the pass server, then shows Wallet's own Add sheet.
struct AddToWalletButton: View {
    let coupon: Coupon
    let quest: Quest

    @State private var isLoading = false
    @State private var adding: AddingPass?
    @State private var failure: String?

    var body: some View {
        VStack(spacing: 10) {
            WalletButtonView {
                Task { await add() }
            }
            .frame(width: 280, height: 52)
            .disabled(isLoading)
            .opacity(isLoading ? 0.4 : 1)
            .overlay {
                if isLoading {
                    ProgressView()
                        .tint(Color.questCream)
                        .accessibilityLabel("Getting your coupon")
                }
            }
            Text("Show it at \(coupon.business) to use it. It works once.")
                .font(.footnote)
                .foregroundStyle(Color.questCream.opacity(0.7))
                .multilineTextAlignment(.center)
        }
        .sheet(item: $adding) { item in
            AddPassesSheet(controller: item.controller) { adding = nil }
                .ignoresSafeArea()
        }
        #if DEBUG
        .task {
            // Debug builds only (-LQTapWallet YES): press the button by itself, for screenshots.
            guard DebugScreen.tapWallet else { return }
            try? await Task.sleep(for: .seconds(1.5))
            await add()
        }
        #endif
        .alert("Couldn't add the coupon", isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(failure ?? "")
        }
    }

    private func add() async {
        guard !isLoading else { return }
        isLoading = true
        defer { isLoading = false }
        do {
            let pass = try await WalletPass.fetch(coupon, for: quest)
            guard let controller = PKAddPassesViewController(pass: pass) else {
                failure = "Wallet couldn't open the coupon. Try again later."
                return
            }
            adding = AddingPass(controller: controller)
        } catch {
            failure = error.localizedDescription
        }
    }
}

private struct AddingPass: Identifiable {
    let id = UUID()
    let controller: PKAddPassesViewController
}

/// PKAddPassButton: Apple's artwork and wording, in the viewer's language.
private struct WalletButtonView: UIViewRepresentable {
    let action: () -> Void

    func makeUIView(context: Context) -> PKAddPassButton {
        let button = PKAddPassButton(addPassButtonStyle: .black)
        button.addTarget(context.coordinator, action: #selector(Coordinator.tapped), for: .touchUpInside)
        return button
    }

    func updateUIView(_ button: PKAddPassButton, context: Context) {
        context.coordinator.action = action
    }

    func makeCoordinator() -> Coordinator { Coordinator(action: action) }

    final class Coordinator: NSObject {
        var action: () -> Void
        init(action: @escaping () -> Void) { self.action = action }
        @objc func tapped() { action() }
    }
}

/// Wallet's sheet that previews the pass with Cancel and Add.
private struct AddPassesSheet: UIViewControllerRepresentable {
    let controller: PKAddPassesViewController
    let onFinish: () -> Void

    func makeUIViewController(context: Context) -> PKAddPassesViewController {
        controller.delegate = context.coordinator
        return controller
    }

    func updateUIViewController(_ controller: PKAddPassesViewController, context: Context) {}

    func makeCoordinator() -> Coordinator { Coordinator(onFinish: onFinish) }

    final class Coordinator: NSObject, PKAddPassesViewControllerDelegate {
        let onFinish: () -> Void
        init(onFinish: @escaping () -> Void) { self.onFinish = onFinish }
        func addPassesViewControllerDidFinish(_ controller: PKAddPassesViewController) { onFinish() }
    }
}
