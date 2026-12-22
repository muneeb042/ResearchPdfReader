import XCTest

/// Uses the iPad app by touch: opens a paper, writes on it, and opens it again.
final class ReadingTests: XCTestCase {
    private func shot(_ app: XCUIApplication, _ name: String) {
        let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }

    func testReadAndWrite() {
        XCUIDevice.shared.orientation = .landscapeLeft
        let app = XCUIApplication()
        app.launch()
        let paper = app.webViews.buttons.containing(NSPredicate(format: "label CONTAINS 'Renamed'")).firstMatch
        XCTAssertTrue(paper.waitForExistence(timeout: 60), "The paper in the library folder shows up")
        shot(app, "ipad-library")
        paper.tap()
        let notes = app.webViews.staticTexts["Why this ratio?"].firstMatch
        XCTAssertTrue(notes.waitForExistence(timeout: 40), "The paper opens with its note")
        shot(app, "ipad-opened")
        let pen = app.webViews.descendants(matching: .any)["Pen"].firstMatch
        XCTAssertTrue(pen.waitForExistence(timeout: 20))
        pen.tap()
        let a = app.coordinate(withNormalizedOffset: CGVector(dx: 0.45, dy: 0.55))
        let b = app.coordinate(withNormalizedOffset: CGVector(dx: 0.60, dy: 0.65))
        a.press(forDuration: 0.05, thenDragTo: b)
        sleep(4)
        shot(app, "ipad-reading")
        app.terminate()
        app.launch()
        XCTAssertTrue(app.webViews.descendants(matching: .any)["Pen"].firstMatch.waitForExistence(timeout: 40), "The paper is open again")
        sleep(4)
        shot(app, "ipad-reopened")
    }
}
