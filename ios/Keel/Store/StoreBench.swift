#if DEBUG
    import StoreKit
    import SwiftUI

    /// A plain panel that drives `Purchases` by hand, since no page can reach it yet. Debug builds only, started with
    /// the argument `-StoreBench`; the tests of the purchase screen use it too (docs/IOS-APP.md).
    struct StoreBench: View {
        static let argument = "-StoreBench"
        /// Draws the app dark whatever the phone is set to: the simulator's setting does not reach a UI test's app.
        static let darkArgument = "-StoreBenchDark"
        static let tag = "00000000-0000-4000-8000-000000000001"

        @State private var answer = "-"
        @State private var held = "-"
        @State private var freeMonth = "-"
        let presenter: () -> UIViewController?

        static func show(in window: UIWindow) {
            let arguments = ProcessInfo.processInfo.arguments
            guard arguments.contains(argument) else { return }
            if arguments.contains(darkArgument) { window.overrideUserInterfaceStyle = .dark }
            weak var controller: UIViewController?
            let host = UIHostingController(rootView: StoreBench { controller })
            controller = host
            window.rootViewController = host
        }

        var body: some View {
            List {
                LabeledContent("Answer") { Text(answer).accessibilityIdentifier("answer") }
                LabeledContent("Unfinished") { Text(held).accessibilityIdentifier("unfinished") }
                LabeledContent("Free month") { Text(freeMonth).accessibilityIdentifier("freeMonth") }
                Button("Open the purchase screen") { Task { await open() } }
                Button("Acknowledge all") { Task { await acknowledgeAll() } }
            }
            .task {
                while !Task.isCancelled {
                    await list()
                    try? await Task.sleep(for: .seconds(1))
                }
            }
        }

        private func open() async {
            guard let presenter = presenter() else { return }
            do {
                answer = "\(try await Purchases.shared.open(tag: Self.tag, over: presenter))"
            } catch {
                answer = "\(error)"
            }
            await list()
        }

        private func acknowledgeAll() async {
            for id in await Purchases.shared.unfinished() { try? await Purchases.shared.acknowledge(id) }
            await list()
        }

        private func list() async {
            var lines: [String] = []
            for await item in Transaction.unfinished {
                let transaction = item.unsafePayloadValue
                let tag = transaction.appAccountToken?.uuidString ?? "no tag"
                lines.append("\(transaction.keelID) \(transaction.productID) \(tag)")
            }
            held = lines.isEmpty ? "none" : lines.joined(separator: "\n")
            freeMonth = "\(await Purchases.shared.freeMonth())"
        }
    }
#endif
