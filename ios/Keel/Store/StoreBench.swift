#if DEBUG
    import StoreKit
    import SwiftUI

    /// A plain panel that drives `Purchases` by hand, with no page and no channel. Debug builds only, started with the
    /// argument `-StoreBench`; the tests of the purchase screen use it too (docs/IOS-PURCHASE.md).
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
            if arguments.contains(StorePage.argument) { return StorePage.show(in: window) }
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

    /// A plain page that asks for the store ops over the channel, in the app's own screen and at Keel's address, since
    /// none of Keel's pages does yet. Debug builds only, started with the argument `-StorePage`. It shows every answer as
    /// it came, and asks what is unfinished as it starts, as Keel's page has to.
    enum StorePage {
        static let argument = "-StorePage"
        /// Loads the page anew once Apple has a purchase in hand, as when iOS stops a page's process to free memory.
        static let againArgument = "-StorePageAgain"

        @MainActor static func show(in window: UIWindow) {
            guard let shell = window.rootViewController as? ShellViewController else { return }
            shell.loadViewIfNeeded()
            let load = { _ = shell.webView.loadHTMLString(html, baseURL: KeelAddress.fromBundle()) }
            load()
            guard ProcessInfo.processInfo.arguments.contains(againArgument) else { return }
            Task {
                while Purchases.shared.visit?.isWorking != true { try? await Task.sleep(for: .milliseconds(100)) }
                load()
            }
        }

        @MainActor private static let html = """
            <!doctype html><html><head><meta name="viewport" content="width=device-width">
            <style>body { font: 17px system-ui; padding: 80px 20px } button { display: block; font: inherit; margin: 12px 0 }</style>
            </head><body><div id="root"><div id="buttons"></div><p id="answer"></p><p id="held"></p></div><script>
            const ask = (op, fields) => webkit.messageHandlers.keel.postMessage({ op, ...fields })
            const say = (id, answer) => { document.getElementById(id).textContent = `${id}: ${JSON.stringify(answer)}` }
            const ids = async () => (await ask('unfinished')).transactions.map((one) => one.transactionId)
            const list = async () => say('held', await ids())
            const button = (label, act) => {
              const made = document.createElement('button')
              made.textContent = label
              made.onclick = act
              document.getElementById('buttons').append(made)
            }
            const asks = (label, op, fields) => button(label, async () => {
              say('answer', '')
              say('answer', await ask(op, fields))
              await list()
            })
            asks('Open the store', 'openStore', { token: '\(StoreBench.tag)' })
            asks('Restore', 'restore')
            asks('Manage', 'manage')
            button('Acknowledge', async () => {
              for (const transactionId of await ids()) await ask('ack', { transactionId })
              await list()
            })
            list()
            </script></body></html>
            """
    }
#endif
