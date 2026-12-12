import UIKit

/// Keel's mark over its name, laid out as the web app's opening screen lays it out (`OpeningScreen.module.css`): a
/// 112-point mark, 14.4 points of space, the name in bold at 25.6 points on a 32.6-point line. The launch screen draws the same, so the
/// launch, this view and the page's own opening follow one another without a jump.
final class BrandMarkView: UIStackView {
    init(showsEgg: Bool) {
        super.init(frame: .zero)
        axis = .vertical
        alignment = .center
        spacing = 14.4
        translatesAutoresizingMaskIntoConstraints = false

        let mark = UIView()
        mark.translatesAutoresizingMaskIntoConstraints = false
        let nest = UIImageView(image: UIImage(named: "Nest"))
        nest.tintColor = UIColor(named: "Text")
        let egg = UIImageView(image: UIImage(named: "Egg"))
        egg.tintColor = UIColor(named: "Brand")
        egg.isHidden = !showsEgg
        for layer in [egg, nest] {
            layer.translatesAutoresizingMaskIntoConstraints = false
            mark.addSubview(layer)
            NSLayoutConstraint.activate([
                layer.leadingAnchor.constraint(equalTo: mark.leadingAnchor),
                layer.trailingAnchor.constraint(equalTo: mark.trailingAnchor),
                layer.topAnchor.constraint(equalTo: mark.topAnchor),
                layer.bottomAnchor.constraint(equalTo: mark.bottomAnchor),
            ])
        }
        NSLayoutConstraint.activate([
            mark.widthAnchor.constraint(equalToConstant: 112),
            mark.heightAnchor.constraint(equalToConstant: 112),
        ])

        let name = UILabel()
        name.text = "Keel"
        name.font = .systemFont(ofSize: 25.6, weight: .bold)
        name.textColor = UIColor(named: "Text")
        name.accessibilityTraits = .header
        name.translatesAutoresizingMaskIntoConstraints = false
        name.heightAnchor.constraint(equalToConstant: Self.nameLineHeight).isActive = true

        addArrangedSubview(mark)
        addArrangedSubview(name)
    }

    /// The height the web view gives the name's line, which is a little taller than a label's own: with the label's
    /// height the mark sat a point lower than the page's.
    static let nameLineHeight: CGFloat = 32.6

    required init(coder: NSCoder) { fatalError("Not used from a storyboard") }
}

/// What shows under the web view until the page draws its own opening over it. The page's first frame has the nest
/// alone, the egg still to arrive, unless the person has asked for less motion.
final class OpeningView: UIView {
    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = UIColor(named: "Background")
        let mark = BrandMarkView(showsEgg: UIAccessibility.isReduceMotionEnabled)
        addSubview(mark)
        NSLayoutConstraint.activate([
            mark.centerXAnchor.constraint(equalTo: centerXAnchor),
            mark.centerYAnchor.constraint(equalTo: centerYAnchor),
        ])
    }

    required init?(coder: NSCoder) { fatalError("Not used from a storyboard") }
}

/// What the app shows before Keel has drawn when it cannot draw: on a first launch there is no saved copy yet, and after
/// that Keel's service worker answers from it when the network fails, but not when a server answers with an error or
/// the address is sent somewhere else.
enum Unreachable: Equatable {
    /// No answer at all: no network, a certificate the phone does not trust, a connection dropped, nothing in time.
    case noConnection
    /// Keel's address answered with an error.
    case serverError
    /// Keel's address sent the app to another page, such as a network's own sign-in page.
    case elsewhere(host: String)

    var title: String {
        switch self {
        case .noConnection: "Keel can\u{2019}t be reached"
        case .serverError: "Keel isn\u{2019}t answering properly"
        case .elsewhere: "Another page wants to open first"
        }
    }

    var body: String {
        switch self {
        case .noConnection:
            "Keel needs a connection the first time it opens on this phone. Check that you are online, then try again."
        case .serverError:
            "Keel\u{2019}s server answered with an error. This is usually brief. Try again in a moment."
        case .elsewhere(let host):
            "Opening Keel led to \(host) instead, which is often a Wi-Fi network asking you to sign in. "
                + "Open it, then come back and try again."
        }
    }
}

final class UnreachableView: UIView {
    let retryButton: UIButton
    /// Shown only for `.elsewhere`: the one way out of the app from this screen, and only on a tap.
    let openButton: UIButton
    private let title = UILabel()
    private let body = UILabel()

    override init(frame: CGRect) {
        var button = UIButton.Configuration.filled()
        button.title = "Try again"
        button.baseBackgroundColor = UIColor(named: "Brand")
        button.baseForegroundColor = UIColor(named: "BrandInk")
        button.cornerStyle = .large
        button.buttonSize = .large
        retryButton = UIButton(configuration: button)
        var open = UIButton.Configuration.plain()
        open.baseForegroundColor = UIColor(named: "Text")
        open.buttonSize = .large
        openButton = UIButton(configuration: open)
        openButton.isHidden = true
        super.init(frame: frame)
        backgroundColor = UIColor(named: "Background")

        title.font = .preferredFont(forTextStyle: .title2).bold()
        title.adjustsFontForContentSizeCategory = true
        title.textColor = UIColor(named: "Text")
        title.textAlignment = .center
        title.numberOfLines = 0
        title.accessibilityTraits = .header

        body.font = .preferredFont(forTextStyle: .body)
        body.adjustsFontForContentSizeCategory = true
        body.textColor = .secondaryLabel
        body.textAlignment = .center
        body.numberOfLines = 0
        show(.noConnection)

        let stack = UIStackView(arrangedSubviews: [BrandMarkView(showsEgg: true), title, body, retryButton, openButton])
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 16
        stack.setCustomSpacing(32, after: stack.arrangedSubviews[0])
        stack.setCustomSpacing(28, after: body)
        stack.setCustomSpacing(8, after: retryButton)
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)
        let margins = safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            stack.centerYAnchor.constraint(equalTo: margins.centerYAnchor),
            stack.leadingAnchor.constraint(equalTo: margins.leadingAnchor, constant: 32),
            stack.trailingAnchor.constraint(equalTo: margins.trailingAnchor, constant: -32),
            stack.topAnchor.constraint(greaterThanOrEqualTo: margins.topAnchor, constant: 16),
            stack.bottomAnchor.constraint(lessThanOrEqualTo: margins.bottomAnchor, constant: -16),
        ])
    }

    func show(_ kind: Unreachable) {
        title.text = kind.title
        body.text = kind.body
        if case .elsewhere(let host) = kind {
            openButton.configuration?.title = "Open \(host)"
            openButton.isHidden = false
        } else {
            openButton.isHidden = true
        }
    }

    required init?(coder: NSCoder) { fatalError("Not used from a storyboard") }
}

private extension UIFont {
    func bold() -> UIFont {
        guard let descriptor = fontDescriptor.withSymbolicTraits(.traitBold) else { return self }
        return UIFont(descriptor: descriptor, size: 0)
    }
}
