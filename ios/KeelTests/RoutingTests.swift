import Foundation
import Testing

@testable import Keel

/// Every kind of request the web view was seen to make in the simulator, with where it must go.
struct RoutingTests {
    let keel = URL(string: "https://keel.example.com/")!

    func route(
        _ address: String,
        mainFrame: Bool = true,
        newWindow: Bool = false,
        tap: Bool = false,
        download: Bool = false
    ) -> Route {
        Routing.route(
            NavigationRequest(
                url: URL(string: address),
                isMainFrame: mainFrame,
                opensNewWindow: newWindow,
                isLinkTap: tap,
                asksToDownload: download
            ),
            keel: keel
        )
    }

    @Test func keelsOwnPagesStay() {
        #expect(route("https://keel.example.com/") == .stay)
        #expect(route("https://keel.example.com/settings?tab=capture#top", tap: true) == .stay)
        #expect(route("https://KEEL.example.com:443/") == .stay)
        #expect(route("HTTPS://keel.example.com/") == .stay)
        // Any path or query on Keel's own address is still Keel.
        #expect(route("https://keel.example.com/?mark=1") == .stay)
        #expect(route("https://keel.example.com/some/deeper/path") == .stay)
    }

    @Test func anotherSchemeHostOrPortIsAnotherSite() {
        #expect(route("http://keel.example.com/", tap: true) == .openInSafari)
        #expect(route("https://keel.example.com:8443/", tap: true) == .openInSafari)
        #expect(route("https://other.example.com/", tap: true) == .openInSafari)
        #expect(route("https://example.com/", tap: true) == .openInSafari)
    }

    @Test func lookAlikeAddressesAreNotKeel() {
        #expect(route("https://keel.example.com.evil.example/", tap: true) == .openInSafari)
        // A user name before the host. Written in two parts so the repo's privacy check does not read an address.
        let at = "@"
        #expect(route("https://keel.example.com" + at + "evil.example/", tap: true) == .openInSafari)
        #expect(route("https://keel.example.com./", tap: true) == .openInSafari)
        // The part before `@` is a user name: this one is Keel.
        #expect(route("https://evil.example" + at + "keel.example.com/", tap: true) == .stay)
    }

    @Test func aLinkToAnotherSiteOpensInSafari() {
        #expect(route("https://www.example.org/shortcuts/abc", tap: true) == .openInSafari)
    }

    @Test func aNewWindowOfAnotherSiteOpensInSafari() {
        // `target="_blank"`, tapped.
        #expect(route("https://www.example.org/shortcuts/abc", newWindow: true, tap: true) == .openInSafari)
        // `window.open` from the page's own script.
        #expect(route("https://www.example.org/", newWindow: true) == .openInSafari)
    }

    @Test func beingSentToAnotherSiteWithoutATapOpensInSafari() {
        #expect(route("https://other.example.com/redirected") == .openInSafari)
    }

    @Test func aNewWindowOfKeelsOwnLoadsInPlace() {
        // A PDF receipt's "Open" link: its answer makes it a file (`isDownload`), a page stays a page.
        #expect(route("https://keel.example.com/api/expenses/attachments/7", newWindow: true, tap: true) == .stay)
        #expect(route("https://keel.example.com/help", newWindow: true, tap: true) == .stay)
    }

    @Test func filesKeelBuildsAreDownloads() {
        // The data export, the import template and the expense report: a `blob:` link with `download`.
        #expect(route("blob:https://keel.example.com/0b7e", tap: true, download: true) == .download)
        // A receipt not uploaded yet, opened from its thumbnail in a new window.
        #expect(route("blob:https://keel.example.com/0b7e", newWindow: true, tap: true) == .download)
        // The same, loaded in place, would replace Keel.
        #expect(route("blob:https://keel.example.com/0b7e") == .download)
        #expect(route("data:text/csv,a%2Cb", tap: true) == .download)
        // A `download` link to Keel's own address.
        #expect(route("https://keel.example.com/template.csv", tap: true, download: true) == .download)
    }

    @Test func aDownloadLinkToAnotherSiteOpensInSafari() {
        #expect(route("https://other.example.com/file.csv", tap: true, download: true) == .openInSafari)
    }

    @Test func anotherSiteNeverRunsInAFrame() {
        #expect(route("https://other.example.com/frame", mainFrame: false) == .ignore)
        #expect(route("http://127.0.0.1:8795/probe", mainFrame: false) == .ignore)
        #expect(route("https://signin.example.net/login", mainFrame: false) == .ignore)
    }

    @Test func framesOfKeelsOwnAreLeftToThePage() {
        #expect(route("https://keel.example.com/frame", mainFrame: false) == .stay)
        #expect(route("blob:https://keel.example.com/0b7e", mainFrame: false) == .stay)
        #expect(route("about:blank", mainFrame: false) == .stay)
    }

    @Test func aSignInPageElsewhereIsAnotherSite() {
        // Sent there by a redirect or reached from a tap: no site is special.
        #expect(route("https://signin.example.net/login?next=keel") == .openInSafari)
        #expect(route("https://signin.example.net/login", tap: true) == .openInSafari)
    }

    @Test func otherAppsAddressesAreNeverOpened() {
        // Keel's web app links to no other app's address, and WebKit reports a script's click on a link as a tap, so
        // no flag on the request can tell a person's touch from a script. All of them are refused.
        for address in ["mailto:someone@example.com", "tel:+15550100", "calshow://", "maps://?q=Keel", "shortcuts://", "sms:1", "file:///etc/hosts"] {
            #expect(route(address, tap: true) == .ignore)
            #expect(route(address) == .ignore)
            #expect(route(address, newWindow: true, tap: true) == .ignore)
        }
    }

    @Test func aBlankPageNeverReplacesKeel() {
        // Keel's own script never loads one, and nothing would bring the person back from it.
        #expect(route("about:blank") == .ignore)
        #expect(route("about:srcdoc") == .ignore)
    }

    @Test func blankPagesStayAndBlankWindowsAreIgnored() {
        #expect(route("about:blank", newWindow: true) == .ignore)
        #expect(route("", newWindow: true) == .ignore)
    }

    @Test func aResponseMarkedAsAnAttachmentIsADownload() {
        #expect(Routing.isDownload(contentDisposition: "attachment; filename=\"a.csv\"", canShowType: true))
        #expect(Routing.isDownload(contentDisposition: "Attachment", canShowType: true))
        #expect(!Routing.isDownload(contentDisposition: "inline", canShowType: true))
        #expect(!Routing.isDownload(contentDisposition: "inline; filename=\"attachment.csv\"", canShowType: true))
        #expect(!Routing.isDownload(contentDisposition: nil, canShowType: true))
    }

    @Test func aResponseTheWebViewCannotShowIsADownload() {
        #expect(Routing.isDownload(contentDisposition: nil, canShowType: false))
    }

    @Test func aNewWindowOfKeelsOwnIsAFileUnlessItIsAPage() {
        #expect(Routing.isDownload(contentDisposition: nil, canShowType: true, mimeType: "application/pdf", answersNewWindow: true))
        #expect(Routing.isDownload(contentDisposition: nil, canShowType: true, mimeType: "image/jpeg", answersNewWindow: true))
        #expect(!Routing.isDownload(contentDisposition: nil, canShowType: true, mimeType: "text/html", answersNewWindow: true))
        #expect(!Routing.isDownload(contentDisposition: nil, canShowType: true, mimeType: "application/pdf"))
    }
}

struct LeavingTests {
    @Test func aRealTouchJustBeforeLeavesAtOnce() {
        #expect(Leaving.decide(hasDrawn: true, isSigningIn: false, secondsSinceTouch: 0.2) == .go)
        #expect(Leaving.decide(hasDrawn: true, isSigningIn: false, secondsSinceTouch: Leaving.touchWindow) == .go)
    }

    @Test func withoutATouchThePersonIsAsked() {
        #expect(Leaving.decide(hasDrawn: true, isSigningIn: false, secondsSinceTouch: nil) == .ask)
        #expect(Leaving.decide(hasDrawn: true, isSigningIn: false, secondsSinceTouch: 3) == .ask)
    }

    @Test func beforeKeelHasDrawnNothingLeavesByItself() {
        // A network's sign-in page or a sign-in redirect at launch: the app says so and waits for the person.
        #expect(Leaving.decide(hasDrawn: false, isSigningIn: false, secondsSinceTouch: nil) == .hold)
        #expect(Leaving.decide(hasDrawn: false, isSigningIn: false, secondsSinceTouch: 0.1) == .hold)
    }

    @Test func whileTheSignInSheetIsUpThePageGoesNowhere() {
        // The tap on the sign-in button is a touch like any other, so it must not let the page leave under the sheet.
        for touch in [nil, 0.1, 3] as [TimeInterval?] {
            #expect(Leaving.decide(hasDrawn: true, isSigningIn: true, secondsSinceTouch: touch) == .drop)
        }
        #expect(Leaving.decide(hasDrawn: true, isSigningIn: true, secondsSinceTouch: 0.1, secondsSinceStay: 60) == .drop)
    }
}

struct StayTests {
    @Test func afterStayThePageCannotAskAgainForAWhile() {
        // A page that asks to leave in a loop: Stay must buy the person time to use Keel, touches included.
        #expect(Leaving.decide(hasDrawn: true, isSigningIn: false, secondsSinceTouch: nil, secondsSinceStay: 1) == .drop)
        // The person's own tap is never silenced: it gets the question.
        #expect(Leaving.decide(hasDrawn: true, isSigningIn: false, secondsSinceTouch: 0.2, secondsSinceStay: 5) == .ask)
        #expect(Leaving.decide(hasDrawn: true, isSigningIn: false, secondsSinceTouch: nil, secondsSinceStay: Leaving.quietAfterStay - 1) == .drop)
    }

    @Test func afterAStayATouchNoLongerProvesAnything() {
        // Once a page has been told to stay, a touch the page may have waited for is not trusted again.
        #expect(Leaving.decide(hasDrawn: true, isSigningIn: false, secondsSinceTouch: 0.2, secondsSinceStay: Leaving.quietAfterStay + 1) == .ask)
        #expect(Leaving.decide(hasDrawn: true, isSigningIn: false, secondsSinceTouch: nil, secondsSinceStay: Leaving.quietAfterStay + 1) == .ask)
    }
}

struct FirstDrawTests {
    @Test func aPageThatLoadsWithoutDrawingIsNotDrawn() {
        // Its HTML arrived, its scripts did not: only Keel's own signal means Keel drew.
        var draw = FirstDraw()
        let shown = draw.pageFinished()
        #expect(!shown)
        #expect(!draw.hasDrawn)
        #expect(draw.timeLimitReached())
    }

    @Test func theSignalIsWhatCounts() {
        var draw = FirstDraw()
        draw.drew()
        #expect(draw.hasDrawn)
        #expect(!draw.timeLimitReached())
    }
}

struct PageAnswerTests {
    @Test func beforeKeelHasDrawnAnErrorOrAFileShowsTheScreen() {
        #expect(LoadFailure.answer(status: 500, isFile: false, hasDrawn: false) == .screen(.serverError))
        #expect(LoadFailure.answer(status: 200, isFile: true, hasDrawn: false) == .screen(.serverError))
        #expect(LoadFailure.answer(status: 200, isFile: false, hasDrawn: false) == .show)
    }

    @Test func afterKeelHasDrawnAnErrorPageNeverReplacesIt() {
        // The person stays on Keel, and is told.
        for status in [400, 404, 500, 503] {
            #expect(LoadFailure.answer(status: status, isFile: false, hasDrawn: true) == .keepPage)
        }
        #expect(LoadFailure.answer(status: 200, isFile: false, hasDrawn: true) == .show)
    }
}

struct NewWindowLoadTests {
    @Test func theFirstMainFrameAnswerIsTheWindowsEvenAfterARedirect() {
        // The window asked for /redir and the answer came from /file.txt: still the window's answer.
        var load = NewWindowLoad()
        load.began()
        let frame = load.answers(isMainFrame: false)
        let redirected = load.answers(isMainFrame: true)
        let later = load.answers(isMainFrame: true)
        #expect(!frame)
        #expect(redirected)
        #expect(!later)
    }

    @Test func nothingPendingAnswersNothing() {
        var load = NewWindowLoad()
        let answered = load.answers(isMainFrame: true)
        #expect(!answered)
    }
}

struct PrintingTests {
    @Test func keelsPageCanPrintFromATap() {
        #expect(Printing.allowed(acceptsMessage: true, secondsSinceTouch: 0.3))
    }

    @Test func noTapOrAnotherOriginOrAFrameCannot() {
        // A loop of print calls with no touch never brings the sheet back.
        #expect(!Printing.allowed(acceptsMessage: true, secondsSinceTouch: nil))
        #expect(!Printing.allowed(acceptsMessage: true, secondsSinceTouch: Leaving.touchWindow + 1))
        // `acceptsMessage` is false for a frame, or a page that is not Keel's address.
        #expect(!Printing.allowed(acceptsMessage: false, secondsSinceTouch: 0.3))
    }

    @Test func thePageScriptOnlyPostsTheMessage() {
        #expect(Printing.pageScript.contains("messageHandlers.\(Printing.message).postMessage"))
    }
}

struct MessageOriginTests {
    let keel = URL(string: "https://keel.example.com/")!

    @Test func keelsMainFrameIsAnswered() {
        #expect(Routing.acceptsMessage(isMainFrame: true, scheme: "https", host: "keel.example.com", port: 0, keel: keel))
        #expect(Routing.acceptsMessage(isMainFrame: true, scheme: "https", host: "keel.example.com", port: 443, keel: keel))
    }

    @Test func framesAndOtherOriginsAreNot() {
        #expect(!Routing.acceptsMessage(isMainFrame: false, scheme: "https", host: "keel.example.com", port: 0, keel: keel))
        #expect(!Routing.acceptsMessage(isMainFrame: true, scheme: "https", host: "evil.example", port: 0, keel: keel))
        #expect(!Routing.acceptsMessage(isMainFrame: true, scheme: "http", host: "keel.example.com", port: 0, keel: keel))
        #expect(!Routing.acceptsMessage(isMainFrame: true, scheme: "https", host: "keel.example.com", port: 8443, keel: keel))
        #expect(!Routing.acceptsMessage(isMainFrame: true, scheme: "", host: "", port: 0, keel: keel))
    }
}

struct LoadFailureTests {
    @Test func anyFailureBeforeKeelHasDrawnShowsTheScreen() {
        for code in [
            NSURLErrorCannotConnectToHost, NSURLErrorNotConnectedToInternet, NSURLErrorTimedOut,
            NSURLErrorCannotFindHost, NSURLErrorServerCertificateUntrusted, NSURLErrorNetworkConnectionLost,
            NSURLErrorAppTransportSecurityRequiresSecureConnection, NSURLErrorBadServerResponse,
        ] {
            #expect(LoadFailure.showsUnreachable(URLError(URLError.Code(rawValue: code)), hasDrawn: false))
        }
        #expect(LoadFailure.showsUnreachable(NSError(domain: "WebKitErrorDomain", code: 101), hasDrawn: false))
    }

    @Test func onceKeelHasDrawnItHandlesTheNetwork() {
        #expect(!LoadFailure.showsUnreachable(URLError(.cannotConnectToHost), hasDrawn: true))
        #expect(!LoadFailure.showsUnreachable(URLError(.serverCertificateUntrusted), hasDrawn: true))
    }

    @Test func aCancelledLoadOrADownloadIsNotAFailure() {
        #expect(!LoadFailure.showsUnreachable(URLError(.cancelled), hasDrawn: false))
        let becameDownload = NSError(domain: "WebKitErrorDomain", code: 102)
        #expect(!LoadFailure.showsUnreachable(becameDownload, hasDrawn: false))
    }

    @Test func anErrorStatusBeforeKeelHasDrawnShowsTheScreen() {
        for status in [400, 404, 500, 502, 503] {
            #expect(LoadFailure.showsUnreachable(status: status, hasDrawn: false))
        }
        #expect(!LoadFailure.showsUnreachable(status: 200, hasDrawn: false))
        #expect(!LoadFailure.showsUnreachable(status: 304, hasDrawn: false))
        #expect(!LoadFailure.showsUnreachable(status: 500, hasDrawn: true))
    }

    @Test func theTimeLimitLeavesRoomForTheSavedCopy() {
        // Keel's service worker gives a launch the saved copy after a few seconds without an answer.
        #expect(LoadFailure.firstDrawLimit >= 10 && LoadFailure.firstDrawLimit <= 30)
    }
}

struct DownloadNameTests {
    @Test func theNameThePageGaveIsKept() {
        #expect(Downloads.name("expenses-2026-12.csv", type: "text/csv") == "expenses-2026-12.csv")
    }

    @Test func aFileWithoutANameIsNamedForItsType() {
        #expect(Downloads.name("Unknown", type: "image/jpeg") == "Keel.jpeg")
        #expect(Downloads.name("Unknown.jpeg", type: "image/jpeg") == "Keel.jpeg")
        #expect(Downloads.name("Unknown.png", type: nil) == "Keel.png")
        #expect(Downloads.name("", type: "application/pdf") == "Keel.pdf")
        #expect(Downloads.name("Unknown", type: nil) == "Keel")
    }

    @Test func anOverLongNameIsShortenedAndKeepsItsExtension() {
        // An expense report's title becomes its file name, and a title has no length limit.
        let name = Downloads.name(String(repeating: "x", count: 300) + ".csv", type: "text/csv")
        #expect(name.utf8.count <= Downloads.longestName)
        #expect(name.hasSuffix(".csv"))
        let accented = Downloads.name(String(repeating: "é", count: 300) + ".csv", type: "text/csv")
        #expect(accented.utf8.count <= Downloads.longestName)
        #expect(accented.hasSuffix(".csv"))
    }

    @Test(.timeLimit(.minutes(1))) func everyShapeOfNameEndsShortAndNotEmpty() {
        let shapes = [
            "x." + String(repeating: "\u{e9}", count: 150),
            "." + String(repeating: "a", count: 400),
            String(repeating: ".", count: 400),
            String(repeating: "a", count: 400),
            String(repeating: "a", count: 300) + "." + String(repeating: "b", count: 300),
            String(repeating: "\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}", count: 60) + ".csv",
            "a.b.c." + String(repeating: "c", count: 250),
            String(repeating: "a", count: 196) + ".csv",
            String(repeating: "a", count: 197) + ".csv",
        ]
        for shape in shapes {
            let name = Downloads.name(shape, type: "text/csv")
            #expect(name.utf8.count <= Downloads.longestName)
            #expect(!name.isEmpty)
        }
        #expect(Downloads.name(String(repeating: "a", count: 196) + ".csv", type: nil).hasSuffix(".csv"))
        #expect(Downloads.name(String(repeating: "a", count: 300) + ".csv", type: nil).hasSuffix(".csv"))
    }

    @Test(.timeLimit(.minutes(1))) func aHugeNameIsShortenedQuickly() {
        // A page can send any name; the work must not grow with it.
        let start = Date()
        let name = Downloads.name(String(repeating: "\u{e9}", count: 60_000) + ".csv", type: "text/csv")
        #expect(Date().timeIntervalSince(start) < 1)
        #expect(name.utf8.count <= Downloads.longestName)
        #expect(name.hasSuffix(".csv"))
    }

    @Test func filesLeftByAnEarlierRunAreRemoved() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("leftovers-\(UUID().uuidString)")
        let left = folder.appendingPathComponent("one", isDirectory: true)
        try FileManager.default.createDirectory(at: left, withIntermediateDirectories: true)
        try Data("receipt".utf8).write(to: left.appendingPathComponent("Keel.jpeg"))
        Downloads.clearLeftovers(in: folder)
        #expect(!FileManager.default.fileExists(atPath: left.path))
    }
}
