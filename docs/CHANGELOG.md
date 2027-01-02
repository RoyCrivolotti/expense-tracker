# Changelog (product-facing)

For users: high-signal UX and reliability changes on `main`. Internal refactors omitted unless they affect behavior.

## January 2027 (A deleted plan payment stays deleted)

- **Deleting the newest payment of a card's installment plan now lasts.** It came back the next time Keel was opened. The plan goes on with the next month's payment, and Plans shows the deleted one as due, with a + to put it back.
- **Taking the newest payment off a card's installment plan no longer makes a second one.** It was there twice, once on its own and once on the plan.
- **Cancelling the newest payment of a card's installment plan no longer stops the plan.** The next month's payment is added as usual.

## January 2027 (The card over the Net worth chart)

- **On a phone, the card over the Net worth chart no longer hides the points it is about when you have a debt.** With no room over or under them it is now drawn narrower, beside them. It can still cover one with very large text, or on the narrowest phones.

## January 2027 (Trend's months)

- **On Analytics, the months under Trend no longer run together.** With amounts in the millions beside the chart, twelve names had no room between them. They are now initials there, with the month you picked still written out.

## January 2027 (Signing in from two tabs at once)

- **Two tabs signing in at the same moment both open.** One of them could stop at "Couldn't load expense data" and "Not
  authenticated" until you tried again. It now waits for the other and opens by itself.

## January 2027 (Offline right after a first sign-in)

- **Keel opens in full offline right after you first sign in on a device.** On a slow connection, Goals, Analytics or
  another screen not opened yet could fail to open offline until you had closed and reopened Keel.

## January 2027 (Clearer steps for bank payments)

- **If you already have a shortcut for your bank, Settings, Capture says to switch it off before you add the new one**, and where its switch is. With both on, each payment arrives twice. It says so again when you add a bank, and above the steps by hand.
- **The steps by hand no longer take the shortcut you just made for an older one**, as they did if your bank's first notification was not a payment. That holds where you made its key in the same browser; elsewhere Keel cannot tell the two apart. The step about the switches now says to leave only one on for each bank.
- **The steps by hand name what iOS 27 shows.** They are two fewer, and each one says what to tap. The notes about older iOS versions and untried screens are gone.

## January 2027 (Five small display faults)

- **"Not saved" no longer covers "Save changes".** On a small phone the button could be the last thing in sight, just where the line comes up. The form now moves up by as much as the line needs.
- **The amounts beside a chart are each written once.** With a payment of 1,50 € Trend could say "1 €" twice, and Net worth over time said the same amount on every line when a balance had moved by cents.
- **The amounts beside a Goals chart are whole in every currency.** In Swiss francs, for one, every amount from 100 to 500 lost its first digit and read as the same one. The plot now starts as far in as the longest amount needs.
- **On a phone, the card over the Net worth chart stays inside its own card.** It could lie over "Time window" in the one below. Where there is no room beside the chart it now lies over the edge of it, on the side away from the points you pressed, or up over the header for as long as it shows. With very large text or a debt on the chart it can still cover one of them, and its figure is in the card.
- **The chart picker on Goals no longer ends on half of "FI"**, which looked like a smudge at the edge on phones 376 to 439px wide. A longer word is cut there instead, so that you can tell there is more.

## January 2027 (Amounts beside Trend)

- **On Analytics, the amounts beside Trend are whole in every currency.** A long one lost part of its first digit, in Swiss francs or Norwegian kroner from about 1.000 and in euros from 100.000. The bars now start as far in as the longest amount needs, and the highest month's figure is no longer squeezed.

## January 2027 (A home is listed in the year you buy it)

- **Every Goals chart lists a home's purchase in the year it is made**, as the phone's list of a year does. Where scenarios start on different days, a home bought in October 2036 was under 2037 only on a tablet, a computer and the full-screen chart. Now it is under 2036 too, with its month. No amount changes.

## January 2027 (Connect an iPhone with one button)

- **Setting up bank payments takes two taps and no typing.** In Settings, Capture, tap Add to Shortcuts, then Connect this iPhone. The app gives the shortcut its key itself, so there is nothing to copy or paste, and it says "Connected, waiting for the first payment" once the phone has answered.
- **Connected phones are listed**, each with when it was last heard from and a button to disconnect it. Your banks are there too, with Add a bank.
- **It appears once whoever runs the app has shared the new shortcut.** Until then set-up is as before, and a shortcut you already have keeps working. The steps by hand are still there, behind Set it up by hand.

## January 2027 (A new payment and its plan are saved together)

- **Adding a payment with an installment plan no longer leaves a loose copy when it cannot be saved.** On a card paid once a month, Keel could fill the payment in from its plan before the payment itself was saved. If the payment was then refused, for example because its flag had been deleted on another device, that copy stayed, and each new try could leave one more. Both are now saved together or not at all. An app that was already open needs to be opened again for this.

## January 2027 (A payment taken off its card plan stays off)

- **Removing a card plan from its only payment, or deleting that payment, no longer brings the payment back.** Keel fills in the payments of a card plan that are due, and it did so again for a plan left with none. The plan now goes with its last payment; one you had cancelled does not count, and stays in the list on no plan. A plan with other payments stays, and so does one on a debit account, where you log each payment yourself.

## January 2027 (A plan added to a payment keeps it one payment)

- **Adding an installment plan to a payment you had already saved no longer leaves that payment twice.** On a card paid once a month, Keel fills in the payments of a plan that are due. It looked as soon as the plan was saved, before the payment was on it, and added the same payment again, and then the plan could be gone too. The plan and its payment are now saved together or not at all. Moving a payment to a new plan removes the old one if that was its only payment and the card is paid once a month; on a debit account the old plan stays. If the payment was put on another plan in the meantime, nothing is saved, the list shows that plan, and you can save again from there. An app that was already open needs to be opened again for this.

## January 2027 (The chart's card when lines end in different years)

- **On a small phone with large text, the card over the Goals chart no longer draws a figure over its name.** Where the lines end in different years, each row says its own, as in "2,90M € (ended 2056)". With no room for that beside the name, the year now goes under the figure. At the usual text size nothing changes.

## January 2027 (A tap on the Dashboard chart's card)

- **In Safari, a tap on the card of a day no longer changes what the month is compared with.** In the month in progress, on a phone, a thin strip of "Last month" showed past the card's top edge, and a tap well inside the card could press it and close the card.

## January 2027 (A bank app with no name)

- **A payment from a bank app whose name does not reach Keel can still be captured**, if the shortcut on the phone also sends the app's identifier. Until now such a payment was refused. Shortcuts already set up work as they did.

## January 2027 (Sheets that close cleanly)

- **Tapping Close twice no longer presses the page under the sheet.** The second tap of a quick double tap could hide a line of the Goals chart or open a payment. It does nothing now, also with Reduce Motion on, whether the first tap was on Close, on Save or another button, or beside the sheet.
- **Every sheet keeps its title and its Close button at the top while you scroll it**, also with large text, on a small phone, sideways or with the keyboard up. Until now only the card statement and the year list did. A sheet's title longer than three lines ends in "…", so there is room left for the rest.
- **A question taller than the screen can be scrolled, with its title in view.** With large text on a small screen, "Delete category?" began above the top edge, where nothing could reach it.

## December 2026 (Titles inside their cards)

- **In Settings, Analytics and Goals each title now sits inside its card, small and grey, as on the Dashboard.** Settings is shorter for it, so more fits on a phone's screen at once.
- **What changes one card is on that card.** Under Spending, By amount or By items and List or Grid are beside the month. Under Progress in Goals, Log check-in is beside History. What spending is grouped by and the choices at the top of Analytics stay on the page, since they change more than one card.
- **The yearly overview under Cash is one card**, where a phone showed one for every month.

## December 2026 (Small buttons are easier to press)

- **On a phone, small buttons take a tap from a finger's 44px of height, and nothing looks different.** Among them are the choices in a small switch ("5Y", "10Y", "All"), the colours, the date fields, the bar of a selection and "Turn off" for a device's notifications. No button's share goes more than half way to the next one, though an iPhone may still give a tap in the space between two to the button with the larger share. The crosses that remove a row or a date in Add multiple are as they were, since they act at once.
- **The plus beside a day in Transactions, and the day itself, take a tap from 36px.** More than that would take the payment above or below. The lines under a chart that hide or show a series have a little more too, and text fields, sliders and the days of the calendar are as they were.

## December 2026 (Every line of the Goals chart in one year)

- **On a phone, one row takes the place of the list under the Goals chart.** Press a year on the chart and the row names it; tap the row for every line in that year with its figure in full, where the card over the chart shortens it. With no year pressed it opens on the year the chips above the chart are for. The arrows beside the year go to the one before or after, and the year pressed on the chart stays pressed when you close the list.
- **A line you have hidden is in the list too**, dimmed and marked, so you can read it without showing it again. Nothing on the page moves as you press, open or close. A tablet and a computer keep what they had.
- **What buying a home did says the month you buy it in.** Where scenarios start on different days, a home bought in October 2036 could be listed under 2037 with no date, and "End invested" could be less than the figure above it for the same year. Each purchase now has its month, on every screen, and its last amount is called "Left after buying". On a phone the list also says which month its figures are for, and has a purchase in the year it is made.
- **The card on a phone's chart goes under the row** when it does not fit above the chart, and never over it.

## December 2026 (Two screens that say what they show)

- **Under Analytics, the choice of comparison says "no comparison" when there is nothing to compare with.** It read "vs last year" beside figures that said "no comparison", as in your first year. The list behind it still offers every comparison. The savings rate, when only it is missing, says "no income" or "no earlier income".
- **A card statement keeps its title and its Close button at the top while you scroll it**, with large text or a phone held sideways.

## December 2026 (Three small display faults)

- **A chart with nothing in it yet no longer says "0,01 €" at its top.** Its axis reads zero, on the Dashboard, in Analytics and in Goals. A balance that never moved is written once beside the chart, not twice.
- **On Net worth over time, the rings at the high and the low are round the Net worth line's own dots**, also on a day when everything was invested and the two lines meet.
- **On Analytics' Spending baseline, the percentage beside "Goals plan assumes" stays inside its card** on a small phone with large text.

## December 2026 (A payment is saved once)

- **A payment is no longer saved twice when the connection drops while you add it.** The payment could be saved and the answer lost on the way back. Chrome then sent it again by itself, and in Safari pressing Add again added a second one. Keel now sends it again itself, twice at most, and however often it arrives it is saved once. It holds for one payment, several, instalments, a reimbursement, an import and To review.
- **When there is still no answer, the form says so, and which payment may already be saved.** It shows what was sent, and that cannot be changed: Try again sends the same once more, and nothing is added twice. Leave asks first and says to look in Transactions. A reimbursement is still waiting there when you close its sheet and open it again. Closing the app forgets it, so look in Transactions first. Correct a payment there once it is saved.
- **To review no longer says that a payment was already decided** when the one who decided it was you, a moment earlier, and the answer was lost. A payment that was added or dismissed elsewhere leaves the list, and Keel says where to look.

## December 2026 (The list's buttons, and bars that show they scroll)

- **On Transactions, Filters and Select are together at the right, with Flagged and Plans at the left.** The number of items and the net spend have a line of their own underneath. All of it stays at the top while you scroll, unless the screen is too short to show it and a transaction too, as on a phone held sideways. Where the screen is narrow or the text large, a button's word gives way to its icon, starting with Flagged.
- **What Spending is grouped by fits on one line on a phone**, "Description" included, and the bar is easier to press. On the smallest phones or with large text it still scrolls sideways, and the next choice is now plainly cut so that you can tell. The chart picker on Goals does the same.

## December 2026 (Fewer sizes, weights and corners)

- **Text, cards and buttons now keep to a small set of sizes on every screen.** There are six text sizes, three weights and three corners, where there were dozens a hair apart. Plain text is a little heavier, cards are a little rounder, and the month's figure on the Dashboard and the headline figure in Goals are larger.

## December 2026 (The spending baseline says what its button does)

- **Under Analytics, Spending baseline now says what its button will do before you press it**, and the button names the figure: "Try 24.000,00 € a year in Goals" instead of "Use in Goals". It does what it did.

## December 2026 (The Dashboard chart against a typical month)

- **On a phone, the dashed line on the Dashboard's chart is now a typical month**: the average, day by day, of the six months before the one on screen that are over. The month is then read against how your months usually go, and not against one month that may have been unusual. The key over the chart says how many months it averages: fewer in a young ledger or where a month had nothing spent in it, and with fewer than two the line stays the month before. The first month you ever entered is never one of them, since you may have begun part-way through it.
- **A switch beside the Expenses figure, Average or Last month, picks which of the two is drawn.** It is remembered on the device. The month's own line and every figure are as they were.
- **With nothing entered yet, the chart shows the current month at zero.** It read "January -∞ €".

## December 2026 (Plainer words)

- **Labels, notes and help say what they mean for your money, not how the app works.** A category in Settings reads "500,00 € a month" instead of "500,00 € · order 0", an account "paid with the statement" instead of "posts when paid", and the Goals card on the Dashboard is two sentences. Long help is shorter, and what it warned about is still there. No figure and no button has changed what it does.

## December 2026 (One family of buttons on Goals)

- **Goals has the same buttons as the rest of the app.** Save is solid blue. Duplicate, Add and Log check-in are a wash of blue. What deletes or throws away (Discard, Delete, the crosses in the lists, and "Reset to defaults" for your milestones) is a wash of red. "Add a change" and "Add life event" lose their dashed outline.
- **What is chosen looks the same everywhere.** On a phone the detail charts are picked from one bar, as the views at the top are. A milestone you follow, a section you jump to and the usual market bounce turn blue while they are on.
- **All of them are easier to press on a phone**, the plus and minus buttons and the scenarios in the list included. A hidden scenario has its name struck through, on a phone as on a computer, instead of fading until it is hard to read.
- **"Never recommend these" in To review is a grey button like the others in the form**, and the answer that stops them is a wash of red.

## December 2026 (A new version without closing the app)

- **The app on your Home Screen now picks up a new version when you come back to it.** It used to stay on the one it was opened with until it was closed. If you were away for five minutes or more it looks for a new version and opens it, as soon as it has arrived. If you have started using the app by then, it waits until you leave it again.
- **An import, an expense report or rows you have picked are no longer cut off by a new version.** It waits until you are done, as it already did for an open form.

## December 2026 (Nothing over the names in Analytics' tables)

- **In Analytics' tables the first column now covers what scrolls under it.** In the Spending grid the dash of a month with nothing spent slid over the category's name, and in Safari thin strokes of the figures could show down the left edge of every table.

## December 2026 (The Goals bar with large text)

- **The bar of inputs under the Goals chart no longer cuts a figure.** With large text in a narrow window a starting balance of a million could read "1.000". An input with a long figure now takes room from the others, a long name is shortened before any figure is, and when that is not enough the inputs go to more than one row. In rows the bar is no longer held over the chart: it sits in its place further down the page.
- **At 1200px wide "Monthly investing" is written out**, where it lost its last letters.
- **Tab through the bar while it is in rows no longer moves the page** in Safari.

## December 2026 (Suggestions when adding a transaction)

- **The suggestions under Description now fit above the keyboard when you add a transaction**, as they already did when editing one. On a small phone with large text they were behind it. The same goes for Add multiple and for editing several at once. The Description box in Add multiple is a little taller, so it is easier to tap.
- **Escape closes the suggestions first.** One press used to ask about discarding what you had typed as well. The next press asks, as before.

## December 2026 (Notes of several lines in an import)

- **A note or description with line breaks now comes back whole when you import an export.** It was cut at the end of its first line, and the lines after it were reported as errors.
- **A stray quote in an edited file can no longer change a row without a word.** The row is read as it is written, or its line is named and left out. A note with a comma and no quotes around it used to be cut at the comma; that line is now named too.

## December 2026 (The lines of the Goals chart, named above it)

- **On a phone, every line of the Goals chart now has a chip above it** with its colour, its name and what it comes to, so the plans can be told apart and compared without touching the chart. The figures are all for one year, which is written above them; a plan with nothing in that year shows its own end and says when that is.
- **Tap a chip to hide its line, and again to bring it back.** That includes the plan you have open and the "from today" line, which could not be hidden before. The dots under Scenarios and the list under the chart follow, and the title says so while the open plan is hidden.

## December 2026 (The Dashboard's titles inside their cards)

- **On the Dashboard, each section's title is inside its card**, with its link or its sort beside it, so each card is one whole thing and more of the month fits on a screen. On a narrow phone or with large text the budgets' sort no longer runs off the side, and the sorts and "View projections" are easier to hit with a finger.

## December 2026 (A decision is saved when you leave the page at once)

- **In Chrome and Edge, a payment you decided on in To review stays decided if you reload or leave the page straight away.** The save waits ten seconds so that you can undo it, and goes out early when the page closes. About half of those early saves never arrived, and the payment was back in To review the next time. Safari and the iPhone were not affected.

## December 2026 (A suggested refund always asks for a look)

- **A payment To review suggests as a refund now has Review instead of the one-tap Add, and asks "Is it a refund?".** The suggestion comes from what you saved before, for messages worded like it or for a monthly payment it matches, and a purchase added as a refund by mistake puts your spending off by twice its amount. Its notification asks the same, and the opened payment says why. Expenses and income are added in one tap as before.

## December 2026 (A long list stays where you are reading it)

- **In Safari and on the iPhone, a long list no longer jumps while the app catches up with the server.** With more than a hundred transactions in the list and the saved copy on screen first, scrolling down before the server's rows had come moved you some 35 rows further down a moment later.
- **Nor does it move when "Showing saved data" comes up above it**, as it does when the server takes more than a few seconds to answer.

## December 2026 (A softer black in the dark theme)

- **The dark theme's page is a step off black now.** Panels, fields, sheets and lines are lighter with it, so each stands out from the page as much as before. The red, the blue and the grey of quieter text are a shade lighter in the dark theme, so that they are as easy to read.
- **The hint in an empty field can be read in both themes.** It was in the browser's own grey, too pale in the light theme on an iPhone and too dark in the dark theme in Chrome.
- **Flags and labels are a little lighter in the dark theme**, and a label's name can be read whichever colour you gave it.
- **The privacy, terms and support pages are in the same colour** when your device is dark.

## December 2026 (A double tap adds one payment)

- **A double tap in To review no longer adds a payment you have not looked at.** The second tap on "Add and next" could land on the next payment's own button, and one on "Review" low in the full list could land on the button of the form it opened. It now does nothing. A tap half a second later works as always.

## December 2026 (Goals from the keyboard in Safari)

- **Tab from a figure in the Goals bar to the slider beside it no longer moves the page** in Safari, with "Press Tab to highlight each item" turned on. The chart you were changing used to scroll off the top of the screen.

## December 2026 (High and low on Analytics' Trend)

- **Trend marks the months with the most and the least spending.** A dotted rule runs across the bars at each, with its figure among the amounts at the side where there is room for it, so you can see where any other month falls between them. A month that is not over can be the highest but is never called the lowest: while its bar is under that rule, the legend says the low is of finished months. Nothing is marked when the two would read the same.

## December 2026 (One refund no longer makes refunds of the rest)

- **Saving one payment from a bank notification as a refund no longer turns the next ones worded like it into refunds.** To review remembers what kind of payment each kind of notification is from what you save. One save of another kind used to change it for every notification after, so a single purchase filed as a refund made a refund of each purchase that followed, one-tap Add included. Once two saves in a row agree, it now takes two in a row of another kind to change it.

## December 2026 (Highs and lows on the net worth chart)

- **"Net worth over time" marks its highest and its lowest check-in.** Each has a ring on the Net worth line and its figure beside it ("High 464k €", "Low 405k €"), for the window you are looking at, from 3M to All. While you read a check-in the two figures step back, so the card and the pressed dots are clear of them, and the rings stay. Nothing is marked when the two would read the same.

## December 2026 (One family of buttons on the pages)

- **The same three kinds of button on the pages.** Open Goals on the Dashboard, the Add and Edit buttons of the Settings lists, "Use in Goals" and "Open in Transactions" in Analytics, Import, the Try again buttons and the tips' buttons are a wash of blue with blue words, where they had a grey, blue or dashed outline. Deleting a plan, a category, an account or your own account is a wash of red.
- **Links that stand alone lose their underline**: View projections, See the month, Reconcile, Clear filters, and Table and Export in Analytics, which had an outline. A link inside a sentence keeps its underline.
- **All of them are easier to press on a phone**, and with large text the buttons of "Installment plans" go under the plan's name instead of over it.

## December 2026 (One family of buttons in the other sheets)

- **The same three kinds of button in the other sheets.** Cancel in "Edit selected", Manage flags and Past reports, Manage plans, Report and Payment in the past reports, Back, CSV and Receipts on an expense report, the second button of a card statement and Dismiss and Stop suggesting on an upcoming payment are a wash of blue with blue words, where they had a grey or a dashed outline. The button that finishes each sheet is filled as before.
- **With large text on a phone, Print on an expense report stays on the screen and a past report's name is no longer cut.** Their buttons take a second line when they have to.

## December 2026 (One family of buttons in the transaction sheets)

- **The type of a transaction is chosen like every other option in the app**: Expense, Income, Invest, Withdraw and Refund sit in one track and the chosen one is raised. Its word is in that type's colour with a bar of the same colour under it, where the whole button was filled. The plan step's New plan, Existing plan and No plan are one track too.
- **Buttons in the New, Edit and Review sheets come in three kinds.** The one that finishes the sheet is filled. Another thing to do there (Add multiple, Duplicate, Don't add, Add another date) is a wash of blue with blue words, and Delete a wash of red. Each changes under the mouse and while you press it.
- **Add receipt, Add note, the flag, the labels and the plan are quiet chips with no dashed outline.** An empty one is grey; one that holds something has its name in the text colour.

## December 2026 (Lighter cards in the dark theme)

- **Cards in the dark theme are a little lighter**, so they stand out from the page in daylight too. Fields, chips and the lines between rows are lighter with them. The light theme is as it was, and nothing has moved.

## December 2026 (Never recommend, as a button)

- **"Never recommend these" at the end of "Review payment" is now a button**, with the notification's words on a line above it. Its two answers, "Keep them" and "Never recommend them", are buttons too, the second outlined in red. Nothing about what they do has changed.

## December 2026 (A bill announced up to two weeks ahead keeps its day)

- **A payment your bank announces up to 14 days ahead is dated the day the bank names.** The limit was 10 days, so a direct debit announced earlier than that, as happens over a run of holidays, was dated the day the notification came and did not say "Announced". A payment already waiting in To review keeps the date it has: change it in Review.

## December 2026 (Clear all, in red)

- **"Clear all in this group" in the Flagged sheet is red, and so is "Clear all" in the question it asks.** It takes the flag off every row of the group, and looked like the buttons beside it that only open something.

## December 2026 (Panels without outlines)

- **Panels no longer have an outline.** The page behind them is a little darker in both themes, and that is what sets them apart. The lines under the header and above the tab bar are gone too, and a panel that scrolls under either is told from it by the same step in tone. Nothing has moved or changed size.

## December 2026 (The Goals chart's card, never over the list)

- **On a phone, the card no longer sits over the list under the Goals chart.** With the chart near the top of the screen there is no room for the card above it, and below it the card would cover the list's own rows; while a line of that list can be read it now shows nothing there, and the rows you can see are the reading, with the pressed year marked on the chart and heading the list. With room above the chart the card shows there as before, and with the list out of sight altogether the card can still sit below the chart.

## December 2026 (The plan in orange)

- **On Goals your plan is drawn in Keel's orange everywhere**: its line, its "from today" line, its chip and its dot in the lists and tables. Every other scenario keeps the colour you gave it, and one that stops being the plan goes back to its own. The line styles have not changed.
- **A scenario saved in amber is now drawn in plum, and one in lime in a darker green.** Both were too close to the orange, lime for someone who does not see red or green. Flags and labels keep the two colours.

## December 2026 (Suggestions when correcting a description)

- **Editing a transaction now suggests descriptions as you type, as adding one does.** Picking one changes the description only: the category, the account and everything else stay as they are. Nothing opens until you type.

## December 2026 (Keel's own colours)

- **Keel has its own blue, green and red, and every word and figure in them can be read** in both themes. Income in the light theme was too pale to read on a card.
- **A figure is green when money comes in, red when something is behind, over or owed, and in the text colour otherwise.** A refund is no longer blue and an investment no longer violet: the row says Refund, Invested or Withdrawn under the amount, and the import preview says it too.
- **Buttons and badges on the dark theme's light blue and red have dark text**, which can be read where white could not.

## December 2026 (The Goals chart's card, only when the list is cut)

- **Pressing the Goals chart on a phone shows the card only when the list under the chart can't be read whole.** When the year and every scenario's row of that list are on screen, the list is what you read and nothing covers it; when any row is cut or off screen, the card appears as before. The pressed year stays marked on the chart either way, and a screen reader hears the same sentence.
- **Scrolling while you press decides again**, and a list right at the edge of the screen doesn't make the card flick on and off.

## December 2026 (A quieter header)

- **The menu, refresh button and month in the header lose the boxes round them.** They are the same controls in the same places, and the header is as tall as before.
- **With larger text on a phone every tab stays on the screen with its name, and the month keeps both its arrows.** Settings, and on the smallest phones Goals, used to go past the edge of the screen and could not be tapped; the next-month arrow did the same. The tab names now stop growing at the size five fit side by side.

## December 2026 (The Goals chart's card on a phone, back)

- **Pressing the Goals chart on a phone shows a card again**, now one line for each scenario: its colour, drawn plain, dashed or dotted as its line is and as the list draws it, its name and its figure for the year you press, in the order of the list under the chart and with the same figures. A name too long for the line is cut short; where two names start alike, the part where they differ is the part that stays.
- **A scenario that has ended has a small ring before its figure**, and the card's title says once when it ended ("ended 2056") instead of after every figure.
- **The card stays above the chart**, out from under your hand, and covers the app's header while it shows if it needs the room. Where all its rows still do not fit, with the largest text, it shows as many as fit and scrolls the rest, instead of not showing at all.
- **A tablet held upright and a narrow window show the card too.** The wide layout and the full-screen chart are unchanged.

## December 2026 (The Goals chart on a phone)

- **Pressing the Goals chart on a phone no longer opens a card over the page.** The year you press is written at the top of its line, and the list under the chart, headed with that year, gives every scenario's figure, and the year a finished one ended. Lift your finger and scroll down to read it: the year stays until you tap somewhere else. A screen reader is told the year and its figures once you stop on one.
- **A tablet held upright and a narrow window work the same way.** The wide layout and the full-screen chart are unchanged.

## December 2026 (Correcting a payment you added from To review)

- **When you rename a payment you added from a bank notification, Keel learns the new name** for that shop instead of the old one. It used to keep counting the name you first saved, however often you corrected it. The next payment of that shop at that price arrives with the new name filled in for you to check.
- **Changing the amount or category, or deleting the payment, corrects what Keel learned too.** A deleted payment no longer counts towards the shop's name, and a corrected category becomes the shop's when that payment was the last one you saved under the name.
- **Editing many rows at once in Transactions counts the same way**, row by row: rename every trip of one ride app in one go and the next trip arrives under the new name.
- Corrections made before this change are not repaired.

## December 2026 (What Keel keeps of a bank notification)

- **When you add or dismiss a payment from a bank notification, Keel deletes the message** and keeps the amount, the date and, when it recognised them, the shop's or person's name. The other numbers in the message and your card's digits go at the same time. They used to stay, and so did up to 200 characters of the message whenever Keel had not worked out the shop's name. What earlier notifications had left was cleared once.
- **A payment you leave waiting in To review loses its message after 60 days**, checked every night, and stays there with its amount and date. The message used to go after 30 days, and only when another notification arrived.
- **The privacy page says so**, and that a name inside the wording Keel remembers from your bank stays for as long as you have an account.

## December 2026 (Receipt photos)

- **Keel removes what the camera wrote in a receipt photo before saving it**: where and when it was taken, the phone and its owner. The picture looks the same. PDFs are saved as they are, and so are the receipts you already have.

## December 2026 (Reading Actual vs plan)

- **The months under "Actual vs plan" no longer run into each other on a phone.** Up to three are shown there, evenly spaced, and up to five on a wider screen. "Net worth over time" spaces its months the same way.
- **An amount of a million or more has two decimals on every Goals screen and on the Dashboard's Goals card** (1,04M €, not 1,0M €), so a plan of 1.040.000 and a balance of 1.000.000 no longer read the same. The scale at the side of a chart keeps the fewest decimals that tell its lines apart.

## December 2026 (An import that stops part way)

- **Settings, Data says how many rows of a file were saved when an import stopped**, and which lines of the file to delete so that the rest can be imported without the same rows twice. It is there after a reload, a lost connection or signing in again, and when you choose the same file again. Choose the file without those lines and it says you can import it; choose one it is not sure about and it says so, with no lines to delete. It used to be said only until you left the page.
- **An import that gets no answer to its first request says that those rows may have been saved.** It used to say only that the connection failed.
- **A second import cannot be started while one is running**, in another tab or after leaving Settings and coming back; the count of the one running shows instead.

## December 2026 (The app's name on a phone)

- **The name at the top is shown whole on every phone, whatever the month.** In months before the latest it was cut or gone on most of them, because the month beside it took the room.
- **The month at the top is written short on a phone** ("Sep 2026"), with the year under it on the narrowest ones. On a wider screen it stays "September 2026".

## December 2026 (One font everywhere)

- **Keel uses the same font on every device.** It is Manrope and comes with the app, where Keel used to take whatever font the phone or computer had. It works offline too. Pop-up date and list pickers, which the device draws, keep the device's own.
- **More amounts line up.** Digits take the same width in chart scales, percentages, milestones, category budgets and the table of when each amount is reached, as they already did in the lists.

## December 2026 (Shop names and reasons in To review)

- **A shop named at the end of your bank's question ("... at CORNER KIOSK?") loses the question mark**, so Keel recognises it when you have saved it before. The same goes for an exclamation mark.
- **A shop whose name is one word with a digit in it ("9FLOWERS") has a name.** It used to say "Unnamed", and saving it taught Keel nothing.
- **"Needs a look because" says only what is true.** In place of "the bank worded this message in a new way" it says you have not added a payment from this kind of message yet, and in place of "it is the first payment from this merchant", that you have not saved anything under the bank's name for this shop yet.
- **A shop you have saved before is never called new.** It says "Still learning" until you have saved two of its notifications, or that you have named it in more than one way.

## December 2026 (Numbers on captured payments)

- **To review and Settings call the digits on a payment a number, not a card**, shown as "****1234". A bank can show a card's digits or an account's own, and Keel cannot tell which.
- **The note under "Remember this number" says every number keeps pointing to the account**, so adding one no longer reads as replacing another.

## December 2026 (Payments announced for a later day)

- **A payment your bank announces for a later day says "Announced" on the To review card**, with the day under its amount ("Charges 14 Dec" until then), and Review instead of the one-tap Add. Review still lets you add it early on purpose.
- **Announced payments still to come sit at the foot of the card under an "Announced" heading**, soonest first, below the payments waiting now.
- **It is not counted until its day comes**, on the card, the Dashboard tab or the Home Screen icon. From that day it counts like any other, from midnight, even with the app left open overnight or with no connection.
- **Its notification says "Announced, due 14 Dec"** ("Announced, arrives 14 Dec" for money coming in), never "Ready to add".
- **A purchase whose notification names a later value date ("Fecha valor"), or money "available" from a later day, is no longer taken for an announcement.** The money moved when the notification came, so it is dated and counted that day.
- **"Same payment?" now asks about an announced bill and its charge when the charge comes a day before the announced day, or for a slightly different amount from the same sender**, so the payment is not saved twice.

## December 2026 (Opening on a bad connection)

- **On a connection that takes requests and never answers (a train, a Wi-Fi that wants its own sign-in), the app opens on your saved data after a few seconds**, read-only. It used to sit on the loading screen for a minute or more. When the server answers, the screen updates where you are.
- **With a connection that works, your saved data shows at once while the latest is fetched**, with the refresh button turning. Nothing can be changed until the latest has arrived.
- **With nothing saved yet, the loading screen gives way to "Try again" after a few seconds.** An answer that comes late still opens the app, and pressing Try again never makes the wait longer.
- **When the server no longer lets you in, what was available offline is removed along with what is on screen**, on a refresh as well as when the app opens.
- **When your sign-in has ended, the app says so**, over your saved data, with a "Sign in again" button. It used to say the server could not be reached. Back on a connection it says so by itself, without a refresh.

## December 2026 (Delete asks first in the edit sheet)

- **Delete in a transaction's edit sheet asks "Delete transaction?" before it removes anything**, the same question a swiped row asks. It used to delete on the first tap. If the delete fails, the sheet stays open and says why.
- **Offline, Spending by category shows this month's amounts even when a month it compares with isn't available offline.** It used to hide the whole list. Now only the ▲/▼ changes are left out, with a line saying why.

## December 2026 (When the recurring charges or receipts can't be fetched)

- **Analytics says "Fetching your recurring charges" at the top, as its cards do.** When they can't be fetched it says "Couldn't fetch your recurring charges, so the figures here may be off."
- **The cards that depend on your recurring charges say so when they can't be fetched**, not only while they are being fetched: "Couldn't fetch your recurring charges. These figures may be off." The line goes once a later fetch works.
- **Receipt storage in Settings says when your receipts can't be read**: "Couldn't read the receipts. Refresh to try again." It used to say "Reading the receipts…" until Settings was opened again.

## December 2026 (Every ledger loads the same way)

- **The app now loads every ledger the way it loaded a large one.** It keeps the last 13 months of transactions on the device, totals for the months before, and asks the server for the rest. The figures are the same. You may see a few things arrive a moment later: Analytics says "Reading the recurring charges" until they are in, Upcoming appears once they are, the counts in Settings say "Reading the counts…" first, and exporting every transaction says how many rows it is reading.
- **Cards that depend on your regular payments say so while those are being fetched.** On Analytics, the spending pace, where the income went, what changed, the detected fixed costs, the pace and "below your average" highlights, and Spending grouped by fixed and flexible show "Fetching your recurring charges. This may change in a moment…" until they arrive.
- **The receipt storage meter in Settings counts every receipt, and says "Reading the receipts…" while it adds them up.** With more than 10,000 transactions it used to count only the receipts of the last 13 months.
- **Opening the app makes two more small requests**, for Recent activity on the Dashboard. In Transactions, a row you selected that was then deleted on another device is counted as selected but "not shown", rather than dropped from the selection.
- **Once you have more than 13 months of data**, the older months are kept on the phone as totals only:
  - Opening the app makes a third small request, for the totals of the older months.
  - In the add form, a description you last used more than 13 months ago is suggested only when you type the start of one of its words, and after the newer ones.
  - In To review, "you usually call this merchant…" only remembers the last 13 months, so a merchant last seen before that looks new.
  - Offline, search covers only the months available offline, and an older month shows its totals with a line saying its transactions aren't available offline.

## December 2026 (One way of loading)

- **The app loads your data one way only.** The older way, which loaded everything in one go, is gone. Nothing looks different, apart from Settings, About this app, which no longer has a "Reads your data" line: there is one answer now.
- **A copy saved for offline use by a much older version is not opened any more.** If that is all a device has, it asks for a connection, and the next time you open the app online it saves a fresh copy.

## December 2026 (When your data can't be opened)

- **If your data can't be read when the app starts, it says why and offers Try again.** It no longer falls back to an older way of loading everything at once. With a saved copy on the device, that opens instead, as before.
- **A month with more than 5,000 transactions can't be opened, and the app says which month it is.**

## December 2026 (One question for a payment told twice)

- **To review asks "Same payment?" when two notices, or a notice and an entry you already have, may be one payment.** A bank often tells one payment several ways: a card hold and then the charge, a bill's notice and then the charge, a purchase and then its balance message. The two are shown together, with a line saying which one stays. "Yes, same" removes the other, and "No, different" keeps both and is never asked again. Both can be undone. The same question is in the review view.
- **It replaces "Is this a duplicate?", "Dismiss duplicate", "Possible duplicate" and "Link instead".** It now also catches a card hold with its charge a day later, and a notice left over after you added the other one. Entries more than five days apart are no longer asked about.
- **A payment that may be an entry you already have is added only once you have answered.**
- **Settings, Capture counts the answers**, under "Capture diagnostics".

## December 2026 (More time to undo in To review)

- **You have ten seconds to undo a decision in To review, and can undo the last two.** It was five seconds, and a second decision took the first one's Undo away. Now the older message moves up and keeps its own Undo. When both are about the same bill, undoing the older one undoes both.

## December 2026 (Stop recommending a kind of notification)

- **"Never recommend a transaction for notifications worded…" is at the end of "Review payment".** It quotes the words it stops, removes the payment you pressed it from, and can be undone for ten seconds. Other payments already waiting stay. If you have added payments from notifications worded like that, it says how many and asks again. To bring them back, choose "Suggest again" under Settings, Capture, "Muted pushes". Adding a payment that was still waiting no longer brings its wording back by itself.

## December 2026 (The type buttons fit a narrow phone)

- **"Refund" is no longer cut off on a small phone.** With a narrow screen or a large font, the row of types in the add form was wider than the form, which then scrolled sideways. The last type now moves to a second line when the row is full.

## December 2026 (Payments leave To review smoothly)

- **A payment you add or remove in To review folds away, and the rows below slide up.** They used to jump in one go, and after "Dismiss duplicate" the row that stayed also moved sideways and changed its name at that moment, which looked like another payment. Undo plays it backwards, and a double tap no longer reaches the row that slides into place.
- **"Dismiss duplicate" says "Duplicate removed".** It said "Not added" with the name the remaining payment had just taken.

## December 2026 (Don't add only removes the payment)

- **"Don't add" never hides later notifications.** Choosing it three times in a row on notifications worded alike, with none of them added, used to stop the next ones from appearing in To review. Now it removes that payment and nothing else. A wording muted earlier stays muted, under Settings, Capture, "Muted pushes", until you choose "Suggest again".

## December 2026 (A credit card's monthly bill is not added as an expense)

- **To review asks whether a payment is a credit card's bill.** When your bank charges a card's monthly bill to your current account, adding it as an expense counted the card's purchases twice. A payment whose name shares a word with one of your cards, or whose amount is within a fifth of what you logged on a card's unpaid statement, now asks "Card bill payment?". Its review shows the statement and how far the charge is from what you logged, and "Mark December paid" marks that statement paid and removes the payment, and the other notices of the same amount, instead of adding anything. You have five seconds to undo it. After that, mark the statement as due from the dashboard. "Not a card bill" stops it asking about that sender, and "This is a card bill" lets you say so for any payment. Once you have said a sender's payments are a card's bill, the next one in range has a "Mark paid" button on the row.

## December 2026 (Money received with a balance alert shows as income)

- **A transfer you received, followed by your bank's balance alert, is suggested as income.** When the transfer's push wrote no sign and its wording had never been saved before, To review showed it as money out, red in the total, even though the balance alert that joined it a second later was a wording you had saved as income. The payment now takes the direction the alert knows. A push that already says which way the money went keeps it.

## November 2026 (Money coming in no longer reads like a bill)

- **A monthly income waiting for review is worded as money coming in.** When your pay arrived on another account than usual, "Review payment" said "you pay Pay from Joint". It now says "Pay usually comes into Joint, so it may have moved", the monthly line says "paid into", and two monthly incomes that both fit ask "Which monthly payment?" rather than "Which monthly bill?". An income or refund in another currency asks for the amount in euros "it came to" rather than what "your bank charged".
- **An income the bank announced and then reported is not called a bill.** When the two wait side by side, "Review payment" now says "Might be the same payment as…" and "received" on such a day, where it said "bill" and "charged". Charges keep their wording.

## November 2026 (Fields no longer hide behind the review buttons)

- **A field you move to in "Review payment" is never left under the buttons at the bottom.** On a short screen, or pressing Tab on a computer, the field you landed on could sit behind the "Don't add" and "Add" bar, so you typed into something you could not see. The sheet now scrolls it clear of the bar. Nothing changes while a phone keyboard is up, when the bar already steps aside.

## November 2026 (Money in and money out stay apart in To review)

- **A payment received is no longer hidden inside a payment sent.** When two bank pushes showed the same amount within two minutes, To review showed them as one payment, even when one was money going out and the other money coming in, so sending 5,00 and getting 5,00 back a minute later showed only the payment sent. Now two pushes are one payment only when both have a minus on the amount or neither has. The cost: a card app that writes a payment without a sign and a bank alert that writes the same payment with a minus now show two payments to review, and you dismiss the extra one.

## November 2026 (Closing a payment goes back to the full list)

- **A payment opened from "See all" goes back to the list when you close it.** Closing it used to land on the Dashboard, so you had to open the list again and find your place. Now the list is still there, scrolled where you left it, without the payments you added or chose not to add in the meantime. When you have decided the last one, both close and you are on the Dashboard. A payment opened from the Dashboard card still closes to the Dashboard.

## November 2026 (Arrows between payments to review)

- **Move between the payments waiting for review without deciding them.** The "Review payment" sheet has arrows beside its title and says where you are ("2 of 6"). The payment you leave stays in To review as it was, and what you typed or chose for it is still there when you come back, until you close the sheet. "Add and next" now counts every payment still waiting, before or after the one on screen, and after the last one in the list it goes back to the one before rather than closing.

## November 2026 (Capture has its own Settings tab)

- **Everything about capture is under Settings, Capture.** The setup steps, the capture key, notifications, linked cards, muted pushes and diagnostics had piled up on the Account tab, which now holds only your sign-in, access requests and the app's version.
- **The setup steps fold away.** They are open until your first payment is captured and closed after that, behind "Show the steps", so the check and the cards under it are the first thing you see. If you open or close them yourself, the app remembers it on that device.
- **If adding the shortcut does not work, you can build it by hand.** Under "Add the shortcut" there is now "Set it up by hand", which shows every step to make the automation yourself, and "Back to the shared shortcut" to return. The manual steps now say to choose the option that runs the automation without asking, so a payment does not wait for you to tap.

## November 2026 (Description suggestions by use)

- **The description box suggests what you use most, and finds a word from inside a description.** Typing "merc" used to list every description starting with it in alphabetical order, so a shop you visit weekly could sit under one you went to once. The list now puts the descriptions you have used most first, the most recent first among equals, and also finds the text inside a description ("cado" finds "Supermercado"), listed after those that start with it. On a ledger too large to hold on the phone, older descriptions are still found by their start only and do not count towards the order.

## November 2026 (Upcoming opens on the month the add form would pick)

- **"+" on an Upcoming row opens on the month a new transaction would.** It filed the charge under the month the series had usually been booked to, so after you changed the day your budget month starts, or once you had moved on from a month, a row could open on a month you had already closed. It now follows the same rule as the add form: the start day for the charge's date, and the next month once the current one is settled. The "For Nov" tag on a row shows when that month is not the one you are looking at. The cost: a charge you always book against its date (a pay on the 28th that you file under the next month) opens on the month its date gives, and you change it by hand.

## November 2026 (New transactions skip a month you have settled)

- **A new transaction no longer lands in a month you have finished.** If every card that spent in the current month has its statement marked paid and you have already logged something in the next month, the Budget month field now starts on the next month, even before your rollover day. Before, it followed the date alone, so an entry made after paying the cards early went into the paid month and showed as already settled. You can still pick any month by hand.

## November 2026 (Pick the budget month's start day from a grid)

- **"Budget month starts on day" in Settings is a picker, and the day you tap shows at once.** It was a number box that kept the old day on screen until the server had saved the new one, and saved on every keystroke, so a tap could take a while to show and typing 13 saved a 1 on the way. Tapping the field now opens days 1 to 28 as four weeks, the same shape as the date picker, with a "Calendar months" button that goes back to day 1. What the day does is unchanged: it only applies to transactions added from now on.

## November 2026 (The app reads your data in parts)

- **The app no longer loads everything at once.** Nothing looks different at the size of your ledger. A ledger over 10,000 transactions is held as the months you are looking at plus the totals of the rest, and the screens that would show only part of it read the rest from the server or say what is not on the phone: Recent activity, the file of every transaction, the saved months when offline and the stopped suggestions.

## November 2026 (Opening the app with no connection shows your last data)

- **The installed app opens on the data it last loaded when there is no connection.** It used to stop at "Can't reach the server", even though it keeps a copy of your data. It now opens on that copy, with a note saying when it was saved and that nothing can be changed until you are back online, and the same happens when the connection is there but the server does not answer. With no connection nothing can check who is holding the phone, so anyone who can open the app on your unlocked phone can read that copy. A refusal from the server removes it, and so does signing out. An app with no saved data yet says "You're offline" and offers Try again, with no Sign in button, since signing in needs the connection too.

## October 2026 (A long Transactions list draws only what is on screen)

- **The Transactions list stays quick with every transaction in it.** With the All dates scope and 25,000 transactions it drew every row, 434,000 page elements and about four seconds before anything showed, and a phone struggled to scroll it. Past 300 rows it now draws the days and rows near the screen, under a thousand elements and about 70 milliseconds. Scrolling, the day headers that stick, folding a day, select mode (Select all and a day's checkbox take in rows that are not drawn), swiping a row and holding one to select it work as before. One difference: the browser's Find in page only sees the rows that are drawn, so use the search box on a long list.

## October 2026 (Upcoming rows say how due they are)

- **Each Upcoming row says when it is due against today.** It showed a bare date under the title Upcoming, so a charge two weeks past read the same as one due tomorrow. Rows now say "Due today", "Due tomorrow", "Due in 3 days", "Due yesterday" or "Due 2 days ago", with the date after it, and a late one is in the warning colour. The date no longer wraps onto a line of its own on a phone.
- **A long Upcoming card folds.** From five rows it keeps the first three in view and folds the rest behind "Show N more", so eight due charges no longer push the transaction list a screen down. Up to four rows still show in full.

## October 2026 (Stop suggesting a series)

- **A cancelled subscription can be stopped, not just dismissed for the month.** Each Upcoming row has a no-entry button next to the "x". It stops suggesting that series on this device until you log a charge for it again, so a subscription you resume comes back without anything to switch on. A toast offers an Undo, and Settings, Preferences lists what is stopped with a "Suggest again" button. Stopping is per device, like dismissals, and does not change Analytics.

## October 2026 (Upcoming follows the dates, not the month on screen)

- **The Upcoming card no longer depends on the month you have open.** It used to look at the month on screen and the one before, so a charge could show under one month and be gone under the next, and a charge due on the first day of a new budget month could not be reminded until something was logged in that month. It now looks only at the dates of each series' own charges. It sits above the current month and the newest month with data, not above an older one, and a suggestion that files under a different month than the one on screen is tagged "For Nov".
- **A charge booked to an unusual month no longer hides the next reminder.** A bill normally filed under one month but once filed under the next (or one paid a couple of days early that landed in the previous month) used to make the card believe the next charge was already in, or that the series had gone quiet. The card now asks whether a charge was logged around the usual date, or up to two weeks before it, whichever month it is booked to.
- **Forgetting to log one charge no longer silences the month after it.** The card waits for two charges: the next one and, if it never gets logged, the one after. The cost is that a cancelled subscription is offered for its next two charges before it leaves the card.
- **An unlogged charge leaves the card after a week.** It was 15 days (a week for last month's). The longer wait kept cancelled subscriptions on screen, but a charge logged 8 to 10 days late had a card for the week before it and none when it was logged.
- **Dismissing a suggestion can be undone, and its buttons are named.** The "x" shows an Undo, hands the focus to the next row, and the buttons read "Add Netflix" and "Dismiss Netflix" to a screen reader, with 44px tap areas. The constant "Monthly" label is gone from the rows.

## October 2026 (Upcoming shows a charge when it is due)

- **A charge you have logged no longer comes back as last month's.** A rent due on a Saturday and paid on the Monday, or a charge booked to the next budget month, kept a "For Oct" card after you had logged it, because it was only matched against the exact budget month. A charge logged from the start of a card's window on now counts as the one it is about.
- **Dismissing a card only dismisses its own series.** Two series with the same name and account but different categories, a subscription and food orders for instance, shared a dismissal. They no longer do, and a dismissal you saved before still applies.
- **A recurring charge no longer shows up weeks before it is due.** The Upcoming card opened its window by the gap between the earliest and the latest day of the month the charge had ever landed on, so one billed on the 1st or the 31st (a spread of 30 days) or a pay date that had moved showed up two to three weeks early. The window is now a day before the predicted date plus however early the last five charges landed, at most four more days. A charge you have not logged stays on the card past its date, for 15 days.
- **A subscription you cancel stops showing after one missed charge** (replaced: it is now offered for two). The card kept suggesting a series until two budget months in a row had no charge, so a cancelled subscription was offered again the month after it was first missed. It now stops once the month before the one on screen has no charge for it. If you only forgot to log a charge, the series comes back as soon as you log it.
- **A charge that never arrives leaves the card after 15 days** (replaced: it is now a week). An unlogged charge used to stay on the card until its budget month was over, so a subscription you had cancelled kept showing for weeks. It now goes 15 days after its date (a week for a charge from last month).
- **Last month's charge stays on the card for a week** (replaced: the card no longer looks at months). The card showed only the month on screen, so a charge due just before the budget month rolled over (a card fee on the 13th, say) disappeared with the month it belonged to, whether or not it had arrived. It now stays for a week after its date, tagged "For Oct", and its "+" adds it to that month. Anything more than a week overdue from last month is left off, since it is more likely a subscription that stopped.
- **A pay date or billing day that moved is followed sooner.** The predicted day and budget month come from the newest three occurrences instead of all of them, so a salary that moved from the 1st to the 20th is expected around the 20th after two payments. Before, it was expected on the 1st until the new day outnumbered the old one.

## October 2026 (pick a milestone on the chart)

- **The grey dotted lines say what they are, and one can be picked.** In Purchasing power the milestone lines slope down (an amount on your account is worth less of the plan's euros each year) and nothing said why. A note under the chart now says what the lines are in each view, and chips list the milestones. Picking one draws its line white, puts a dot with the year where each path reaches it, says at its right end what it is worth there ("= 110k € in 2026 euros"), and lists the month and how long from today for each path. With none picked the chart has no labels.
- **The milestone lines can be switched off.** A Milestones switch at the start of the chip row takes the lines, the chips and the note off the chart (the FI target stays), and the choice is kept on that device.

## October 2026 (new plans start for a long retirement)

- **A new plan starts with the money lasting 40 years at a 3,5% withdrawal rate**, where it started at 30 years and 4%. In the app's own replay, 4% for 30 years lasts in about 86 of 100 simulated markets and 3,5% for 40 years in about 85, so the default no longer looks safer than it is for a retirement that begins early. The FI target for the same spending is higher (30.000 € a year needs 857.143 € at 3,5% and 750.000 € at 4%). Only a plan created from now on starts there: every saved scenario keeps its years and rate, and either can be changed on any plan.

## October 2026 (less to read on the Plan page)

- **Rent vs buy, Housing, FI inputs and the spread card say what a reader needs and keep the rest behind a note.** On a house plan the Plan page had about 800 words of prose against about 340 before the changes, most of it explaining how each figure was counted. What stops a wrong decision stays in view: the loan and upkeep come from your income and not the portfolio, rates are entered as quoted, spend is before the tax on what you withdraw, the years the money must last point to a rule of thumb and not a promise, selling costs and tax are left out of Rent vs buy, and only the market changes in the spread. How the price, fees, rent and rates are counted, the guide for the years and the FI formula, what Rent vs buy assumes and how to read the spread are in closed notes ("How these are counted", "How FI is worked out", "What this assumes", "How to read it").
- **Purchase cost reads "Year 8 takes 70.871 € from the portfolio"** instead of "Purchase cost from portfolio, in 2026 euros: ... dip on the invested line in year 8", with the account figure in brackets.

## October 2026 (a house paid early or late in the gap split)

- **A house bought a few weeks before its anniversary no longer reads as under-saving by its price.** The split counted the plan's payment on the plan's anniversary and the recorded withdrawal on its own date, so the weeks between showed the whole payment as money not saved (or, paid just after a check-in, as saved). A recorded payment now counts from the day it was made; the gap to the plan's line still shows it, as timing.

## October 2026 (the server checks what it stores)

- **A malformed life event can no longer blank the app.** A stored `[null]` or an amount that was text made the Goals screen throw, with nothing above it to catch it and no way to repair the row from the app. The server now refuses a life event that is not a year from 0 to 100, a whole number of cents and a label, and a stored row that already holds one reads without the bad entries.
- **The server refuses numbers no plan has**: a horizon past 100 years, amounts past a hundred billion euros, a return or house growth outside -50% to +100%, a mortgage rate outside 0 to 100%, a purchase year past 200, a plan start outside 2000 to 2100 and a name past 100 characters (the name boxes stop there, and a copy of a long name is cut to fit instead of being refused). A request that leaves out a number a scenario needs now says which one, instead of failing as an unexplained error.
- **Check-in balances and the opening balances are checked.** A balance must be a whole number of cents, a hundred billion euros at most either way (a negative one is an overdrawn account), and the opening investments cannot be negative.

## October 2026 (the number boxes stop guessing)

- **A number with a letter in it is no longer read as the digits in it.** "250k" in an amount became 250, "1e9" became 19 and "1.5M" became 1,50; "about 4" in a percentage became the least the field allows, which for the withdrawal rate multiplied the FI target by eight. The box now goes back to what it had, as it already did for text with no digit. This covers the amounts, years and percentages on the Plan page, the levers bar, a milestone's amount and a check-in's balances.
- **"1,234.56" is read as one thousand two hundred and thirty-four and fifty-six cents in a comma format**, and "1.234,56" in a point format, where each was read as 1,23. With both marks in the text, the later one is the decimal mark.
- **An amount must be written as one.** "1..5", "1,2,3", "5-5", "1 2" and "15CHF00" are refused and the box goes back, where they were read as 1,5, 1,23, 55, 12 and 1.500. A currency symbol may stand at either end, once.
- **A check-in balance typed into and left as text goes back to what it held when you entered it**, not to the first digit typed ("1e9" had left 1).
- **A percentage box shows a second decimal when the value has one**: 3.25% reads "3,25", not "3,3", and tabbing through it no longer writes 3.3% back.
- **A very long number is held to 100 billion** instead of becoming Infinity, and a number held to the most or least a field takes shows that value in the box instead of what was typed (100 years in the horizon box stays "100" over a 60 it was already at).

## October 2026 (first-run texts point at things that are there)

- **Three empty-state sentences now point where the thing is.** With no plan, Progress said to open a scenario "under Plan" and choose Use as my plan, which does not exist before a scenario is saved: it now says to save one on the Plan page (Scenarios on a phone). With no account, the history said "Log your first snapshot above" although nothing is above: it says to set up an account in Assumptions. Rent vs buy with no house price says where the price is set.
- **The spread card is not replayed while the phone shows the Scenarios half**, where it is hidden under the controls being edited.

## October 2026 (yen and won in a comma number style)

- **An amount in a currency with no cents (yen, won) no longer reads as nothing under the German number style.** The decimal mark was read off a sample of the currency, which has no decimal part, so it was left as a point, the thousands mark of that style: the box showed 123.456.00 and tabbing through it saved 0. The mark now comes from the number style.

## October 2026 (Save says what it left out)

- **Save no longer says just "Saved" while a change or an event is still open to add.** The form for a monthly change or a life event keeps what is typed in it until Add, and Save writes the scenario without it, so "Saved Path A" read as if the half-typed change were in. The toast now says "What you are still adding or editing is not in it yet."

## October 2026 (moving the plan start past a monthly change)

- **A monthly change dated before the new plan start becomes the starting amount.** Moving the start date later left the change where it was, and the plan quietly used its amount while the starting amount in the box and the first line of the history still showed the old one (500 € shown, 800 € used). The change now folds into the starting amount, as a re-baseline already did, and leaves the history.

## October 2026 (behind because of the market is not an alarm)

- **Behind plan is no longer red when your investing is what the plan asks.** Someone who puts in exactly the plan reads Behind in a lot of ordinary markets (about 4 in 10 over a year, in a simulation with a 15% yearly bounce), because the balance is compared with a straight line and a market is not one. When the split shows what you put in is at least the plan's, the verdict keeps its figure and its words, is drawn muted with "not from your investing" beside it, and the split says the gap comes from the market and where the plan started. A low or unrecorded saving stays red.

## October 2026 (found by the last review before the planning changes landed)

- **A balance exactly on the plan's line no longer reads as started behind.** The gap split took the start part from the plan's own path and not from the line the status compares with, so a first check-in a few years in, exactly on the line, showed thousands behind "at the start" and offered to restart the plan. The start part is now the first check-in's gap to the line.
- **A good month is no longer "more than markets give".** The 30% line was held against what a short stretch would compound to over a year, so +3% in five weeks tripped it. Under a year it is held against the growth the stretch had.
- **A milestone is not on track in green when your check-ins put it past its target.** The chip judged the plan's own date; once the plan restarted from your latest check-in reaches it after the target, or not at all, the chip says behind and shows both dates.
- **Edit and the remove cross of a change are 24px, and stay together when the row wraps.** They were 26 by 15 and 13 by 16 pixels, 4px apart.
- **The shortfall note is announced when it appears**, the years under the rent vs buy chart say they count from the purchase ("10y"), and the house price hint says the price is the one at the plan's start.
- **The spread card on a phone no longer makes the page jump on its first tap in Safari**: its code is fetched ahead of its chip. A card scrolling near the screen reads the last sighting of a batch, not the first.
- **A mortgage term shorter than a day is refused**, where 5e-324 years made the payment infinite.

## October 2026 (words that were not true for every plan)

- **Rent vs buy no longer says buying stays ahead "the whole way"** above a legend that shows the buyer starting lower by the fees. It says buying is ahead in every year after you buy, and the note on what the plan leaves out says while owning costs more a month than renting, which is when it is true.
- **A restart that reaches FI beside a plan that does not still says FI** ("from today, FI around Apr 2052"); the word came only from the plan's own part.
- **The Progress net worth tile says "as logged"**, since the investments tile under it is brought back to the plan's start and the two cannot be subtracted to find the cash.
- **The glossary's guide and run count follow your number style**, as its worked example does ("3.5% up to 49" and "10,000 different markets" for the 1,234.56 style), and so does the inflation under Actual vs plan. A smaller bounce is said to last more often at a return like the default, since at about 1% or less luck is what rescues a plan.

## October 2026 (an app opened before the deploy keeps working)

- **A client opened before this release no longer goes to NaN.** The API stopped sending a scenario's `annualContributionGrowth`, which the previous client still multiplies into every projection, so a session open across the deploy showed NaN on the Goals tab until it was reloaded. The API sends 0 for it for one release.

## October 2026 (layout)

- **The month a change in the monthly investing starts in is no longer cut.** In a half column on a laptop 1024 to 1366px wide the Edit button took the room of the label and it read "from Ma...". The row wraps instead.
- **The gap split's amounts stay inside their box at large text.** At 200% text on a 360px phone they ended 23 to 45px past it; a row wraps its amount to the next line instead.
- **The stepper under the spending stays where a thumb put it.** It moved down 17px as the figure above it gained a digit (35 to 36 years).
- **Arrowing along the Chart tab's chips brings the one it lands on into view**, and the saved Market bounce preset has a border in forced colours.

## October 2026 (the plan's money in your currency)

- **The plan's money is named after the currency you track in.** It said "2026 euros" to someone tracking in US dollars ("$8,080,343.70 in 2026 euros"), and the settings offer fourteen currencies. It says "2026 US dollars", "2026 British pounds" and so on now, in the settings text, the charts' hints, the notes, the re-baseline summary and the glossary (whose example is worked out in your number style). Nothing changes for euros.

## October 2026 (what the plan counts and what it leaves out)

- **The return and spending notes say what the plan leaves out.** Enter the rate the money compounds at, not the average of yearly returns (higher by about a point for stocks), and the return after fund costs and tax; the spending is before the tax on what is withdrawn, so add it.
- **The withdrawal guide is called a rule of thumb**, not a safe rate: each rate in it fails in 13 to 24 of 100 simulated markets under the defaults once the money has to last 30 years or more (4% over 20 years fails in 4), and the FI chart says how often.
- **Choosing a bond-heavy bounce says to lower the return too.** The usual bounces of 11% and 7% lower only the bounce, and with the return left at a stock-like 5% the chance of the money lasting jumped from 86 to 93 or 99 of 100. The glossary gives 86 for a 5% return and a 15% bounce, which is when it is true.
- **The odds line says what its cut-off means.** "In the unluckiest tenth it lasts 26 years" read as what the worst tenth gets, when 26 is the best of that tenth. It says "in 10 of the 100 it lasts 26 years or less".
- **The note that unrecorded investing counts as the market shows whenever the saving reads less than planned**, not only below half of the plan: someone who invested exactly the plan and recorded 60% of it read two false rows of about 5.000 euros each.
- **The shaded band says "up to three points" below a 3% return**, where it stops at zero. The timing row of the gap split says it is not something you did.

## October 2026 (rent vs buy says what it assumes)

- **Rent vs buy no longer says buying was ahead for years it was not.** "Buying is ahead for the first 15 years" was written from the last year buying led, so a buyer who trailed in the opening years (the fees weigh) was said to lead them. It says "Renting overtakes buying 16 years after you buy and stays ahead to the end", which is always true.
- **The note says what moves the answer.** What savings and the house grow at, that the buyer spends the fees at once, when the loan is paid off, and what owning costs a month against renting, in the words of the marker ("Owning costs less a month", not "Owning cheaper", which read as buying being cheaper).
- **The plan says what it does not charge the portfolio for.** A house takes the down payment and the fees out of the plan's portfolio and nothing else: the loan and the upkeep come out of the rest of the income. The House section and the chart's note say so, and where to say otherwise (Monthly investing over time).

## October 2026 (the spread card loads and behaves)

- **Dragging a control is no longer held up by the two market replays.** Every committed edit reran the spread card's 10.000 runs and the retirement replays for cards a screen or two down the page. On a laptop slowed to a quarter of its speed, 20 presses of the arrow key on the return slider made 6 or 7 pauses of 100 ms or more, the longest about 240 ms; now none. The replays wait until the edits have stopped and the card is near the screen, and the spread card does not fetch its code before then.
- **A spread card that does not load no longer blanks the page.** A failed fetch of the card's code unmounted the whole app, Dashboard and Settings included. Only the card says it could not be shown, with a Reload button.
- **The spread card has the whole width under the two columns** on a wide screen instead of being a fourth card in one of them, which left the columns about 1.000px apart.
- **Its table scrolls inside the card when the text is large** instead of spilling out of it.

## October 2026 (the spread table's euros)

- **The spread table says which euros each amount is in.** A 750.000 € milestone (an amount on your account) sat above a 750.000 € FI target (an amount in the plan's euros) with different answers and no reason. The milestone rows say "on your account", the FI row says "in 2026 euros", and the caption names the chart's euros and the table's.
- **The runs that get there are counted out of 100 without rounding a risk away.** 4 runs in 10.000 missing a milestone read "100 of 100"; they read 99 now, as the retirement line already did.
- **The spread card says what a run is and where the bounce is set** before it uses either word.

## October 2026 (one rounding for every path)

- **A plan restarted on its own line reads the same as the plan.** The plan's years to a milestone were rounded up to a yearly step from its start and then again after taking today off, while the restart from a check-in was rounded once, so someone exactly on the plan read "1 year sooner" and the plan's cells could be up to two years later than the date on Progress. Every row is rounded once now, from the day the path reaches the amount, and "up to a year later" is what the caption says and what it is.
- **The plan's FI and its restart's are read on one axis.** Beside a restart the plan's FI year and the restart's were counted from two different days, so a restart that is behind could read a year sooner. Both are given as a month, on the dashboard card and in the comparison table.

## October 2026 (the last figures with no money named)

- **The Progress snapshot adds up.** The balance was in euros on the account and the plan projection beside it in the plan's euros, so taking one from the other did not give the gap printed above them (180k and 158k under "On track, -438 €"). Both are in the plan's euros now and say so, the balance as logged is in the hover text, and the net worth tile is called "Net worth, all accounts". The History rows say their gap is for the investments, in the plan's euros.
- **The dashboard card and the full-screen chart name their euros**, as the Goals page does.
- **The purchase cost, the fees and a one-off event say what they come to on the account** in the year they fall in, not only in the plan's euros.

## October 2026 (does the money last)

- **The FI drawdown says in how many of 100 runs the money lasts.** A retirement that starts at the FI target, with the spending taken out each year for the years it must last, is replayed in the same 10.000 markets as the spread card. For 30.000 € a year over 30 years it says the money lasts in 86 of 100 runs at 4%, against 92 at 3,5% and 96 at 3%, and how long it lasts in the unluckiest tenth when it does not last in all. It uses your plan's own withdrawal rate first, the market bounce from Assumptions, and the typical return of the plan. It is shown where FI is never reached too: it is about how safe the target is.

## October 2026 (which euros, and both of them)

- **Every figure says which euros it is in.** The plan counts in the euros of its start year, so "2026 euros" is what that many euros bought in 2026, and your account will show a bigger number later. The projection chart names its euros beside its title (and says "in euros on your account in each year" in the Nominal view), and so do the FI chart, the comparison, the history charts and the composition chart. "Today's money" is gone from the app.
- **The numbers that matter are given both ways.** The net worth where the plan ends, in 2026 euros and on your account in that year (under the chart on a wide screen, in the summary and the narrative on a phone). The FI target the same, where the plan reaches it. Spending and rent under their fields say what they come to on the account where it counts. "Where you are today" says what your latest check-in is worth in the money the FI target is in.
- **The glossary explains the two.** "The plan's euros and your account" has a worked amount.

## October 2026 (how far luck could move the plan)

- **A new card shows the plan against 10.000 different markets.** The plan is one line, which is the middle of the futures and not a floor. The card replays it with random yearly returns around the typical one, draws the middle run, the middle half as a shaded band and the 10th and 90th rank as dashed lines, and says in a sentence where they end. A table gives the years in which the middle half of the runs and 8 in 10 of them first reach each milestone and the FI target ("2044 to 2049", or "not within 30 years"), and how many of 100 runs get there. It uses the Market bounce from Assumptions, shows in the Nominal view when that is chosen, and has the whole width under the two columns on a wide screen and is last in the phone's chart picker, "Spread". Only the market changes in the replay: the saving, the house, the events and the inflation are as planned.

## October 2026 (the market's bounce is a setting)

- **Assumptions has a Market bounce card.** How far a single year's return strays from the typical one, from 0 to 50%, with three usual choices beside the stepper: world stocks 15%, stocks and bonds 11%, mostly bonds 7%. It is one value for every scenario, 15% until set. The spread card uses it, and a plan's own return stays the typical growth. Needs migration 0034 on production before this is deployed.

## October 2026 (how long the money must last)

- **"Years the money must last" is an input.** The FI drawdown was drawn over 30 years, or the plan's horizon if that was shorter, written into the code. It is a per-scenario input next to the withdrawal rate now, from 1 to 100 years, and the drawdown runs for it. Existing scenarios keep 30, so nothing moves except a plan with a horizon under 30 years, whose drawdown is no longer cut short by it. Needs migration 0033 on production before this is deployed.
- **The withdrawal rate gets a guide that follows the years.** 4% up to 35 years, 3,5% up to 49, 3,25% from 50: money that has to last longer can be spent more slowly. Changing the years moves the rate to the guide, unless you have set the rate yourself, in which case it stays.
- **The FI target is shown at 4%, 3,5% and 3%.** Beside the target the plan uses, "the same spending needs 750k € at 4,0%, 857k € at 3,5% or 1,0M € at 3,0%", in the FI chart and in Where you are today.

## October 2026 (Rent vs buy says what it compares)

- **It starts when you buy.** The chart compared buying today at today's price whatever year the plan buys in, so a house bought in year 8 looked as cheap as one bought now. It now starts at the purchase year at the price the house will cost then, and counts years after buying.
- **It runs past the loan.** Until ten years after the loan is paid off, which is where a buyer's month changes most, and not only to the plan's horizon.
- **The readout says what each side holds.** Renter: the cash they start with, grown, and what they have invested since. Buyer: house worth, loan left and savings. Under it, what each pays and invests a month, and what the year before had when the buyer's investing jumps, as it does when the loan is paid off.
- **Two turning points are named on the chart**: when owning starts to cost less a month than renting, and the year the loan is paid off.
- **The note says what is assumed**: the cash both start with, rent flat in real terms, the scenario's own upkeep rate, no costs of selling, the year it compares from, the money the figures are in, and that it is not the plan's own net worth.

## October 2026 (the upkeep of the house is an input)

- **Rent vs buy shows what it assumes for owning costs.** It had counted 1,5% of the house's value a year (repairs, property tax and insurance) against the buyer without saying so. The Housing section now has "Upkeep, tax and insurance", per scenario, beside the rent, and the chart reads it and states the rate in its note. Existing scenarios keep 1,5%, so no figure moves until it is changed. Needs migration 0032 on production before this is deployed.

## October 2026 (Progress says where the gap comes from)

- **Ahead or behind now comes with the reasons.** Under the status line, rows in the plan's euros that add up to the gap: where you started, investing more or less than the plan puts in, the market doing better or worse than the plan assumes, and a small muted line for how the plan counts time within each year. A row that is nothing is left out. For example, 12.000 € ahead: +9.000 € from investing more than planned, +4.000 € from the market, -1.000 € from a lower start.
- **Saving and the market are said together when they cannot be told apart.** Nothing recorded as an investment while the plan invests, a house payment with no withdrawal recorded, or a balance that grew faster than markets give: the market would otherwise take credit for money that only moved, so the row says so and what to record.
- **The re-baseline hint no longer fires on noise.** It said the plan's starting point was wrong whenever the gap had held still for half a year, which is what a plan with a good start and an ordinary market does about half the time, and it said the same to someone who had stopped investing. The restart is offered now when where the plan started is what explains the gap, and the gap is worth at least three planned months.

## October 2026 (the return is not given when it is money moved in)

- **A balance that grew by transfers nobody recorded no longer reads as a return.** The measured return counts any rise that is not an investment transaction as growth, so an account opened with a transfer a day before the next check-in read about 72% a year, and a year of unrecorded monthly deposits read 18%. When the plan expects investing and none is recorded in the period, or the period would be more than 30% a year, Progress says so and what to add (Investment transactions), instead of a percentage.
- **Two check-ins on one day count as one.** A correction logged the same day was read as a return over no time at all. The one logged last is used.

## October 2026 (restarting a plan counts it in the new year's euros)

- **Spending, rent, fees and one-off amounts are brought forward.** Re-baselining moves the start to today but left the amounts typed in the old start's euros as they were, so after 3 years at 2% inflation 30.000 € of spending still read 30.000 € where it is 31.836 €. The FI target came out about 6% low, and in the sample plan without its house someone exactly on plan was told FI is a year earlier than the plan says. They are now multiplied by the inflation of the years that passed, and the sheet says what each became.
- **A house not yet bought is priced by houses, not by inflation.** A 300.000 € house with prices up 3% a year reads 327.818 € after 3 years.
- **A house already bought is held as owned, with what is still owed.** It used to restart as a 300.000 € house with a full 25-year loan at 80% of that price. In the sample plan, restarted 2 years after the purchase, it is worth 403.175 € with 287.186 € left over 23 years, the loan's own schedule, which the sheet says is assumed.
- **The dotted "from today" line is drawn in the plan's money.** It was plotted as if the check-in's euros were the plan start's.
- **A mortgage term can be a part year**, and a number or percent field no longer rewrites a value you only tabbed through (a 22,5 year term became 23).

## October 2026 (milestones are dated on the account)

- **A milestone is reached when the account shows it.** A milestone is a number of euros you want to see on the account, but it was compared with the plan's line in the euros of the plan start, which are worth more than the euros of a later year, so every date came out later than the account would show it, by years for a far one. It is now compared with the line grown by the inflation since the start. In the demo plan, 1,5M moves from Nov 2031 to Aug 2030, 2,5M from Feb 2039 to Apr 2036 and 5M from Mar 2049 to Jan 2044.
- **The chip says what the amount is worth by then.** "Expected Aug 21, 2030 (worth about 1.375.100 € in 2026 euros)", and when a house payment or event takes the plan back under it, the month it falls back below.
- **The table, the timeline and the narrative agree with the chip.** Their years are the day the chip gives, rounded up.
- **Both chart views draw the targets.** A milestone is flat in Nominal and falls with the inflation in Purchasing power, the FI target the other way round. Nominal drew neither before.
- **The wording.** The glossary, the milestone settings, the table's hint and the Nominal note say a milestone is an amount on your account.

## October 2026 (ahead and behind follow the plan through a house purchase)

- **Someone exactly on plan reads on track all year.** The plan's line sloped from one year-end to the next, but a house payment or a one-off event happens on the anniversary, so in the year before one the line was already falling while the portfolio was not. A week before a 70.871 € payment the badge showed about 69.500 € ahead and 51 months ahead, and a bonus did the same in reverse. The line now rises through the year and steps on the anniversary, in the badge, Progress, the Actual vs plan chart, the hero chart and its band, and the line from today.
- **No months across a purchase.** A balance the line only has on the other side of a house payment or event is not "three years ahead". The gap in euros is shown, with a line saying months are not counted across it.
- **On track means within a month either way.** A balance a few euros behind the line used to read "€ behind" in red. It reads On track now, in the badge and in Progress.
- **A purchase a fortnight early or late is not 70.000 € off.** Within a month of the anniversary a balance is read against the plan with the payment made, or not yet made, whichever it is nearer, and Progress says so.
- **A date is a month.** The point on the line reads "around Jul 2033", not a day it cannot know.
- **The plan's years are counted on the calendar.** A year of 365,25 days put the fifth anniversary 0,7 of a day short of 5, which mattered once the steps sat on the anniversaries. A check-in before the start or after the last year has no line to read, and Progress says which, instead of saying there is no start date.

## October 2026 (the house is bought at the price it has risen to)

- **A house bought later costs what it will cost then.** The price you enter is today's, but the plan took the down payment, the loan and the withdrawal from that same price whenever the house was bought, so a house bought in year 8 cost no more than one bought today. It now rises by what houses beat inflation by until the purchase year: a 300.000 € house with prices up 3% a year and inflation at 2% costs about 324.353 € in 2026 euros in year 8 (380.031 € when you pay it), not 300.000 €. The price field says so under it. Plans with no house, or a house already owned, do not move; a house bought later in a plan where houses rise faster than inflation now needs a larger down payment, which can show up as a bigger dip on the invested line.

## October 2026 (new plans start at a cautious return)

- **A new plan starts at a 5% real return, not 7%.** Over the very long run world stocks returned about 5% a year after inflation, and many forecasts are lower, so 7% was the optimistic end and it was what everyone who did not change the field got. A note under Real return says so. Plans already saved keep their own return.

## October 2026 (the pace and the return say no more than they know)

- **The pace is read on whole months.** The month still under way counted as a full one, so someone who invests on the 25th read 833 against 1.000, in red, from the 1st to the 24th of every month. It is left out now, a month with no transactions at all counts as a month of nothing invested (it was skipped, which flattered the average), and within 2% of the plan's figure is on pace where any shortfall read red. The dashboard headline uses the same months.
- **The sentence is true of its months.** "Since the plan started" is said only when the months start there; when the record begins later it says "recorded", and with only the month under way there is no pace line at all.
- **A yearly return from under ten years is not coloured.** At 17% volatility the standard error of a yearly return is about 12 points after two years and 5 after ten, so green or red said ahead or behind where the figure cannot tell. It is shown plain, with "A few years of returns say little about a long-run 7,0% a year", and keeps its colour from ten years of check-ins.

## October 2026 (plainer wording on the plan screens)

Text only; no figure moves.

- **The shaded band says what it shows.** It is the plan at a return three points either side, which reads like a confidence interval and is not one. The caption now says it shows how much the return matters, not how likely an outcome is, and the phone caption, which said nothing about the band, has a sentence for it.
- **The FI drawdown says it is an illustration.** It takes the plan's return every year, so it shows how the target works and not what a bad first decade would do. The caption and the glossary say so.
- **The glossary says payments land at the end of the year.** That is a little cautious against paying every month, up to about 3% over thirty years at 7%, and it is what the plan has always done.
- **Re-baselining no longer promises the gap measures only what you do next.** The gap restarts from zero but still moves with markets, so the three places that explain a re-baseline now say it follows what you invest and how markets do.
- **The inflation texts say the monthly amount is what you send.** The Assumptions intro and the inflation setting still described a plan where the monthly amount was in today's money.
- **"2 years ahead", not "more than 2 years ahead", at exactly 24 months, and "1 month late", not "1 months late".**

## October 2026 (a plan the portfolio cannot pay for says so)

Checked in Chromium at 1280px and at 375px, in the light and the dark theme.

- **A house or a life event that costs more than the portfolio holds is flagged under the chart.** The plan took the money out anyway and carried a negative balance that compounded like a debt, with nothing on the screen saying so: 20.000 € and 500 € a month has 62.555 € by year 5, so it cannot pay the 80.000 € down payment on a 400.000 € house, yet the chart drew a line and a net worth. The note names the year and how far below zero it goes ("The house needs more than the portfolio holds in year 5. It takes 80.000 € out (the down payment and the costs) and leaves the portfolio 17.445 € below zero"), and blames the life event instead when the house alone fits. The figures do not change; a plan that fits shows nothing.

## October 2026 (the inflation preview shows the plan at that rate)

- **Trying another inflation rate in the Nominal view draws the plan at that rate.** Since the monthly amount became what you send, the plan itself depends on the inflation, but the preview only drew the saved line higher, which counted each payment as if it grew with prices. With 2% saved and 6% tried, a plan of 20.000 € and 1.000 € a month read 6,25M € at year 30; at 6% it is 4,81M €, the figure the chart shows when 6% is saved. The rest of Goals keeps the saved rate, as before.

## October 2026 (rent vs buy says who leads)

- **Rent vs buy names who is ahead and from when.** At the defaults (a 400.000 € house, 1.200 € rent) it said "Buying overtakes renting around year 1" while renting led by about 640.000 € after thirty years: the first year buying drew level was called a breakeven, though renting pulled ahead again from year 5. It now says "Renting overtakes buying 5 years after you buy and stays ahead to the end", or the year buying gets ahead and stays ahead.
- **The note says the buyer's figure is before the costs of selling**, which the comparison does not include.

## October 2026 (the measured return, against like for like)

- **A return under a year is set against what the plan expects over the same days.** It said "returned 3,0% so far against the 7,0% a year that the plan assumes", a total over a few weeks beside a yearly rate, which reads as behind or ahead whatever the plan expects. It now says what the plan assumes over those days (about 3,6% for 146 days at 7% after inflation and 2% inflation), with the rate and the inflation it comes from. From a year on it is still a yearly rate, after inflation, against the plan's.

## October 2026 (monthly investing, as a history)

Checked in Chromium and in Safari's engine, at 1280px and at 375px.

- **The monthly amount reads as a history.** The section, now called "Monthly investing over time", starts with the amount the plan starts with, on the plan's start date, and then lists each change from a month on: 1.000 € from 25 Jun 2026, 1.500 € from Mar '28, a pause from Jan '30. The line under it says the first line is the amount you start with and where it is set, which is the bar when it is in the bar and Portfolio when it is not.
- **A change can be edited where it is.** Its month and its amount, with Save and Cancel, instead of removing it and adding it again.
- **A scenario can have thirty changes, not ten**, enough for a change a year over a thirty-year plan.
- **A pause says "pause"** rather than 0,00 €/mo, and the text above the list says to enter 0 for one.

## October 2026 (monthly investing is what you send)

- **The monthly amount is what leaves your account, and the plan counts it in the euros of its start year.** The plan used to read 1.000 € a month as 1.000 € of today's money every year, which meant sending more each year: 3% inflation takes it to about 2.400 € by year 30. Someone who sends the same 1.000 € for thirty years was shown a plan that needs those larger payments. Now 1.000 € means 1.000 € each month, and each year's payments are brought back by the assumed inflation, so by year 30 a payment counts for about 55% of what the same amount did at the start at 2% inflation (41% at 3%). The figures of every saved scenario come out lower when inflation is above 0%, by more the longer the horizon.
- **The editor and the glossary say so.** "Monthly investing" has an entry under "What do these terms mean?", and the section for changes starts with what the amount is and how it is counted.
- **The pace comparison is in one money.** What the plan invests each month and what the transactions show are both what left the account, where before the plan's figure was in the plan's euros.

## October 2026 (Contribution growth removed)

- **Contribution growth is gone from the inputs.** It raised the monthly amount by a percentage on each anniversary of the plan start, which was easy to set without seeing what it did: 3% a year turned 1.000 € a month into about 2.400 € by year 30. A raise is now a dated change under "Monthly investing over time", which says the month and the amount. The setting was at 0% on every saved scenario, so no figure moves.
- **A saved levers bar that had it drops it.** The five inputs the bar keeps are unchanged otherwise.
- **A re-baseline takes the amount you are investing at the check-in.** It used to count the raises so far, rounded to the nearest whole year, so the amount could come out one raise ahead for up to six months.

## October 2026 (months ahead or behind, along the plan)

- **"Months ahead" is now the distance along the plan's line.** It used to divide the gap in money by what the plan invests each month. That left out what the portfolio earns by itself, so a gap read as more months than the chart shows (10.000 € ahead on 1.400 € a month said 7 months, where the plan's line gets there in 5), and it jumped on the day the monthly amount changed. The figure is now the months between the check-in and the point on the plan's line that has your balance, and the Progress snapshot says when that is: "12 months ahead of the plan, which only reaches this balance around Oct 2027".
- **A pause no longer takes it away.** With a month of nothing there was no monthly amount to divide by, so no months were shown and the dashboard badge said "On track" however far ahead you were. The line keeps rising with the return during a pause, so it has a distance.
- **When the plan's line never has your balance there are no months, and the gap in money is said instead.** That is a balance above where the plan ends or below where it started, as after taking a house deposit out earlier than planned. The dashboard badge then reads "5k € behind" rather than a month count that was never measured.

## October 2026 (values on the chart)

Checked in Chromium and in Safari's engine, at 1280x800 and wider.

- **Each line's value is on the chart, beside its dot.** At the year you point at, a solid chip in the line's colour sits level with the dot, so the amounts can be read and compared without looking up at the scenario chips. Where the right has no room (the last years) the chips move to the left of the dots. Chips that would overlap are moved together, in the order of the lines, centred on where the lines are.
- **The plan's from-today line has a chip too**, a wash of the plan's colour with a dotted edge like its line, and a hollow dot on the line. It was the one line with neither, and its figure was only in the key under the chart. It is a chip of its own, never merged with the plan's solid one that is the same colour.
- **Lines that read the same figure share one chip**, with a dot of each colour, so a scenario and its copy take one place and not two.
- **The shaded band's over and under values are on the chart too**, in dashed chips above and below, each with the return it stands for (for example "4,0% · 1,38M €"). They belong to the open scenario, since the band is the line being edited.
- **Millions are written to two decimals** on the chart's chips and the line under it (2,26M €, not 2,3M €). Thousands stay whole, and the axes and tooltips keep one decimal.
- **The scenario chips above the chart show the whole amount**, to the euro (2.241.873 €), since the rounded one is now on the chart. The phone is unchanged.

## October 2026 (scenario chips)

Checked in Chromium and in Safari's engine, at 1280x800 and wider, and on an iPad.

- **One set of chips above the chart replaces the scenario tabs and the chart's legend.** Each chip has the scenario's colour, its whole name (on two lines where it needs them), its value in the year you point at (the last year when you are not pointing), and an eye to hide its line. All chips are one width and wrap to more rows, so a long name never cuts another chip or overlaps it. Plan and Edited sit inside the open chip, under its value, so the name keeps its width. The line under the chart keeps the year and the plan-from-today key.
- **The purchase breakdown has a place under the chart.** It floated over the bottom of the chart and hid the axis labels and part of the lines. It now takes the place of the note about the dashed lines while you point at a purchase year, in room that is kept whenever a line has a purchase, so nothing is covered and nothing moves. The chart is 316px tall on a wide screen, down from 330, to make room for the taller open chip.
- **Duplicate, the options menu and Save / Discard are in the title row**, beside the Plan | Progress | Assumptions switch, so editing a scenario no longer changes what is above the chart.

## October 2026 (the projection, full screen)

Checked in Chromium and in Safari's engine, upright at 375x812 and on its side at 812x375.

- **The Invested portfolio projection opens full screen on a phone.** A button at the end of the card's title opens the chart over the whole screen, turned a quarter turn when the phone is held upright (with a line that says to turn it to the left), as the milestone sheet is. Thirty years get about 17px each across instead of about 8, and the plot is taller.
- **A rail beside the chart reads the year.** It lists every line's value in the year you touch, with the purchase breakdown under it, and tapping a scenario there still hides or shows its line. The year stays when you lift your finger, and a screen reader is told it once the year settles.
- **The readout can float over the chart.** A control in the rail takes the rail away, so the chart has the whole width, and the same readout becomes a card over it that you drag by its grip, or move with the arrow keys, anywhere inside the chart. It is always shown whole, with nothing to scroll: a corner makes the whole card larger or smaller, and in a year with a purchase its breakdown is a column beside the scenarios. It stays until its cross puts it back in the rail, and it never leaves the chart or covers the bar. The sheet always opens with the rail.
- **The bar has the window buttons and the Nominal / Purchasing power switch**, and the window buttons are the card's own, so closing the sheet leaves the card as you set it.

## October 2026 (Analytics, made clearer)

- **Cash starts counting at your first count.** Months from before you began counting are muted and never asked for, and the first count is the starting point that drift is measured from, instead of showing every month since the opening balance as new drift.
- **Each comparison chip names what it compares against**, for example "vs 2.840 € last month", so a percentage can be checked.
- **"Where the income went" counts the same days as the headline numbers** while the month is open.
- **The cards explain themselves.** Pace, allocation and baseline each have a closed "How is this calculated?" note, and a new closed "Detected fixed costs" card lists every pattern and instalment plan counted as fixed, with the ones taken out of this month's pace budget marked.
- **The spending baseline says what it is**: a trailing average over the history there is (up to 12 months), not a calendar year, to set against Goals' Annual spend at FI.
- **Merchant is now Description**, since the app has no merchant, only the transaction's text. A By amount / By items sort works for every grouping.

## October 2026 (renaming transactions in bulk)

**Edit selected can now set the description on every chosen transaction.** Search for the old name in
Transactions, select the rows and tick Description; the sheet lists the descriptions it is about to
replace, and picking an existing one reuses its spelling. Rows that end up with the same description
count as one recurring pattern in Analytics, so this is how "NETFLIX.COM" and "Netflix 0912" become a
single line. The confirmation names the new description ("Renamed 14 transactions to Netflix").

## October 2026 (Goals: monthly investing that changes)

- **A scenario can change what it invests each month, from a date.** "From March 2028, 2,500 a
  month", or a pause, added under "Monthly investing over time" on the Goals plan. Before the first
  change the scenario is exactly as it was, so nothing you have saved moves. After one, the line,
  the milestone dates, the comparison table and the "What this means" sentence follow it.
- **The figures that compare you with the plan follow it too.** Months ahead or behind, the pace
  sentence, the dashboard headline and the investing-against-plan chart now read the amount the
  plan was investing at the time, not the amount it started with. This also corrects plans that
  grow their monthly amount each year, which were being measured against their first year.
- **A re-baseline carries the changes.** It restarts from the amount in force at the check-in and
  keeps only the changes still to come, on their own months.

## October 2026 (the Analytics redesign)

Analytics was a spreadsheet, ported: four wide tables and three small charts that reported numbers
and stopped. It is now three views — **Overview**, **Spending**, **Cash** — identical on phone and
desktop, each built to answer a question and lead somewhere.

- **Two correctness bugs fixed first.** Dashboard and Analytics disagreed on net saving whenever a
  card statement was unpaid (they counted charges on different bases); both now default to the
  committed basis, with a visible committed/paid toggle and the basis named next to it. And the
  desktop "YTD" column summed every month in the data, so it would have been wrong from the first
  January with two years of data; it is now the calendar year through the selected month, and says
  which year.
- **Overview: how am I doing?** Five tiles (income, spent, net saved, savings rate, invested), each
  with a sparkline and a change chip naming its baseline — last month, your 3-month average, or last
  year. A trend chart with the unpaid share of each month hatched; clicking a month moves the page
  there. Flexible-spending pace against what the budget implies, with fixed costs counted but kept
  out of the clock. Up to three signals computed from your numbers, each opening the place to act.
  Where the income went, what changed, and the spending baseline. An open month is only ever
  compared with the same days of other months.
- **Spending: where does it go?** Ranked rows grouped by category, fixed vs flexible (detected from
  instalment plans and recurring patterns, not tagged by hand), label (your trips) or merchant.
  Category rows carry a budget bullet with a "where should I be today" tick; every row opens its
  story — typical month, worst month, months over (against today's budget, and saying so), the
  month's biggest transactions — and a deep link that lands on Transactions with the filters set.
  The original spreadsheet grid stays one tap away as the Grid mode, now with CSV export.
- **Cash: do my numbers match?** One dot per month (counted, drift found, ready, waiting on its
  statement) and a banner pointing at the month ready to count. A bridge from opening cash to
  expected cash with the count entered right under it, drift bars with a ±5 € tolerance band, and
  balances labelled as cost — the "net worth" column is gone; market value lives in Goals. The
  full table sits in a fold for audit.
- **The baseline feeds Goals.** "Use in Goals" opens the scenario editor with your measured spend
  prefilled as an unsaved draft; saving stays yours.
- **Removed:** the pie (ranked rows beat it at comparison), the two-line YTD chart (the gap between
  the lines was the information), the duplicate month picker on the phone, and the Monthly totals
  table as a section (it lives behind the trend's Table toggle).
- **The open month is counted from its own first day.** With a rollover day, a budget month starts
  on that day of the month before, but the like-for-like cut used the day of the calendar month, so
  on a day-13 rollover the open month's first weeks were left out of the numbers until it closed.
  Spent, pace, movers and the Spending rows now cut every month at the same number of days since it
  began.
- **Year to date and the last 12 months are compared with the same months a year earlier**, with
  the open month and its counterpart cut at the same days. The baseline used to shift back by the
  window's own length, which overlapped the window across a gap in the data and read as a drop
  whenever the month was half over.
- **The pace clock measures the categories that have a budget.** Spend in a category with no
  budget no longer turns the meter red against an envelope it was never part of.
- **Cash names one month ready to count**, in the banner and the Overview signal alike, and a
  month that has not ended shows as such instead of "ready".
- **Use in Goals says what it did**, with a toast naming the annual spend it set and that it is
  unsaved.

## October 2026 (typed numbers in Assumptions)

- **A milestone amount is read by the currency's format.** The field was a number field, which reads the browser's idea of a number and not the currency's: typing "150.000" for a hundred and fifty thousand euros saved 150. It is now a text field with the decimal keypad, written as the currency writes it ("150.000,00") and read as the rest of the app reads an amount, so "150.000" is 150 000 where the point groups thousands, "150,000" is where the comma does, and "2500,5" in a point currency is 2 500,50. Text with no digit in it puts the saved amount back, as before. The stepper arrows that moved it by 1 000 are gone.
- **The cash reserve is whole months.** "1e1", which a number field lets through, was saved as 10 months. It now takes digits (and "6.0" or "6,0"), and anything else puts the saved value back.

## October 2026 (years to milestone on a phone)

Measured on phones 320, 375 and 430px wide, with 1, 3 and 12 milestones, in Chromium and in Safari's engine.

- **The table shows as many milestone columns as the screen holds, and the rest are a page away.** Seven columns in 325px left each one about 30px wide, so the heads and the figures ran into each other. A page now holds 3 columns at 320px, 4 at 375px and 4 to 5 at 430px, none narrower than 46px, and chips above the table ("150k-400k", "500k-1,5M") turn the page. The milestones are split as evenly as they can be, so no page is left with one column, and a tablet or a phone on its side that can hold them all shows one page with no chips.
- **A path's whole name is shown, on as many lines as it takes.** It was cut after two lines at 60px wide ("Investm ent-focus..."). The names now take 38% of the table, and the plan's "plan" tag is back next to its name.
- **Milestones every path already has are one line of text, not a column of ticks.** "Already there on every path: 100k, 200k (by May '26)". A milestone that only some paths have stays a column. If every milestone is there already, nothing is folded.
- **A second way to read the table, "By goal".** Pick a milestone (the chips scroll, with Previous and Next buttons) and the paths are listed under it, soonest first, each with its whole name, the years or the calendar year, a bar for how far away it is and, with "vs plan" on, how much sooner or later than the plan. The wide page is as it was.
- **A sheet with every milestone, from an "All milestones" button.** Where the card is paged, the button opens the whole table over the screen: every milestone is a column (the ones the card folds too, with the currency sign), the names and the heads are held while the figures scroll, and years or calendar year and "vs plan" are the card's own, so it keeps them when the sheet closes. On a phone on its side the bar is one row. Escape and the close button leave it, with the focus back on the button.
- **Held upright, the sheet is drawn on its side.** A page cannot turn a locked phone (Safari on iPhone has no `screen.orientation.lock`, and elsewhere it only works in full screen), so on a touch phone under 600px wide held upright the sheet takes a quarter turn and says "Turn your phone to the left to read this." Turn the phone and it straightens; with the phone's rotation unlocked it does that by itself. Scrolling, taps, the pinned names and heads, and the notch and home indicator (which swap sides with the turn) work as they do on its side; checked on an iPhone 17 in the iOS simulator. A mouse in a narrow window, or a tablet, gets the sheet as it is.

## October 2026 (stars and the controls beside them)

Measured by pressing a grid of points inside every control on the Plan page with the inputs panel open, on touch screens 1032x1376, 1133x744 and 1366x1024 and with a mouse, in Chromium and in Safari's engine.

- **A press on a control next to a star is the control's.** The star's tap area is taller and wider than the star so a finger can find it, and it reached over its neighbours. On an iPad 1032px wide, a press on the right part of the Contribution growth + button starred the next column's input instead of adding to the percentage (20 of 45 points over the button), and the ends of three sliders, the left edge of the House price, Purchase fees, Rent and Annual spend fields, and the plan start date and Re-baseline buttons did the same. At 1032x1376 that was 62 of the points sampled, over 11 controls; with a mouse it was 5, over one slider. The star's area now sits under every input and label it reaches over, so it is only what nothing else has taken, and no control loses a point to a star in either state of the bar.
- **The star's area in the inputs panel is the 24px gutter it hangs in, 44px high, on a touch screen**, where it was 46 wide (35 wide for the first column's star, which has the card's padding beside it). The star itself and everything around it are as they were, and the bar's stars keep their full area.
- **A percentage stepper is 8px narrower on a touch screen, with 4px less between it and its label.** In the narrowest columns (an iPad 1032px wide) its + button reached 9px past its column and under the next column's star, which a taller area could not fix. The field between - and + is 40px wide, not 48.
- **Where the bar's levers wrap onto two rows**, a slider stays above the star of the lever below it.
- **A percentage's + button no longer hangs over the next column in a wider font.** In a font a little wider than a Mac's (CI's Linux fonts, or Windows and Android) the label of Contribution growth and House appreciation could not be narrower than its longest word, so the row came out 2px wider than its four-column panel and the + button covered 2px of the next column's star. The label may now shrink (breaking a word as a last resort) and the gap is smaller. With the usual fonts the rows are exactly as they were.

## October 2026 (years to milestone, counted from today)

- **Every row counts its years from today.** A path's years used to count from its own start date, so a scenario that started two years ago said "7y" for a milestone that is five years away, and the "from today" row counted from your latest check-in. Each cell is now the whole years from today until the path reaches the milestone, rounded up, so "Years from now" means what it says. A path that started less than a year ago shows the same numbers as before. A milestone a path passed before today is a tick, and its sentence says so ("reached it before today, in 2025"). "Calendar year" is unchanged. The hint under the title says how the years are counted.
- **"vs plan" works on every row.** It skipped any path whose scenario started on another day than the plan, which on real data is every one, so the rows grew taller and the line under each cell stayed empty. It now shows how many years sooner or later than the plan each path gets there, for every path including the plan from today, as the difference of the two cells on screen. The plan's own row and rows with nothing to compare no longer reserve a blank line.
- **The milestone columns are the same width.** One long name, such as "3rd goal (phase 1)", made its column and its tinted boxes about twice as wide as the others. On the wide page every column is now the same width: a long name wraps to two lines and then ends in an ellipsis (the full name is in its tooltip), and the table scrolls inside its card when there are too many columns to fit. The phone layout is unchanged.
- **The timeline starts at "now".** The axis counted from the plan's start year; it now starts today, every path's line starts at "now", and each dot is where the table's cell for it says, with the calendar year still underneath.

## October 2026 (Save says why it is off when you press it)

- **Pressing a Save that needs a name says why.** With a scenario's name cleared, the Save buttons (Save changes in the scenario row and in the phone's pinned row and card, Save scenario for a draft, and every Save as new) still look off, but a tap, a click, Enter or Space on one now shows "Give the scenario a name to save it" at the bottom of the screen, and a mouse pointing at it gets the same words as a tooltip. A screen reader reads them as the button's description. Before, the button was disabled, which a finger and a mouse cannot press, so all it could do was sit there.
- **No line of text for it.** The words that sat beside the button on the wide page and under the buttons on the phone are gone, so nothing in the page moves or changes size when a name is cleared; the pinned chart, chips and Save row keep their height. A Save that is off because a save is under way stays plainly disabled, with nothing to say.

## October 2026 (years to milestone as a timeline)

- **The card has a Timeline view beside the Table, on the wide page.** A switch in the card's header (from 900px wide; the phone keeps the table alone) shows each path as a row on one axis of years, with the calendar year underneath. Every milestone is a dot at the year the path reaches it, and milestones that fall in the same year share one dot with their number.
- **Badges for what is already there and what is out of reach.** Milestones a path already has, or that a check-in reached, are one badge at the left edge ("✓ 3"); the ones not within the path's horizon are one badge past the end of the line ("→ 2"). A path with a shorter horizon than the longest ends in hatching, the path you are editing is dashed, and the plan from today sits under the plan and lands on its own calendar years.
- **Follow one milestone.** Pressing a milestone's chip dims the other dots, writes the year on each path's dot for it and joins those dots with a dashed line, so you can see which path gets there first.
- **The same sentences.** Pointing at, focusing or tapping a dot or badge writes the same kind of plain sentence under the timeline as the table does, and every dot and badge is a button with that sentence as its name. Tab goes through them path by path, and Enter or Space reads one out.

## October 2026 (the years to milestone table)

- **The table is neutral, with a tint for distance.** The cells were fixed pastel colours, from green to red, that glared in the dark theme. A cell is now plain text on a tint of the theme's accent that deepens with the years (the darkest is the longest horizon among the rows), "already there" is a tick, and "not within the horizon" is a hatched box with the horizon and a plus. A line under the table says what each means. The text is always the normal colour, so it reads in both themes and in forced colours, where the tint goes and the numbers stay.
- **Pointing at a cell says it in a sentence.** Pointing at, focusing or tapping a cell marks its row and column and writes one sentence under the table, such as "Path B reaches 750k in 6 years, by 2032. Your check-ins reached it by May '26." Every cell carries the same sentence for a screen reader. The arrow keys, Home and End move between cells, and the grid is one Tab stop.
- **Years from now or calendar year.** A switch above the table shows each cell as the year the path gets there instead of the years it takes. The hint under the title now says that a year here is the yearly step at which a path first reaches the amount, so it can be up to a year later than the date on the Progress tab.
- **"vs plan" shows who is ahead.** The button puts, under each cell, how many years sooner (green, with a minus) or later (with a plus) than the plan the path gets there, "=" when level, and "sooner" or "later" where one of the two never gets there. The plan and the plan from today have no figure, and neither does a path that starts on another day than the plan, whose years are counted from somewhere else. With no scenario marked as the current plan the button is off and says why.
- **On the phone the seven milestones fit 375px.** Amounts lose the currency sign in the column heads, the check-in dates take two lines and the columns lose their padding. At 320px the table scrolls in its own box with the names held.

## October 2026 (messages on the wide Goals page)

- **"Removed Real return from the bar", with its Undo, now shows at the bottom left, in the side rail.** It was centred over the levers bar. At 1200x800 and 1280x800, where the bar is held to the bottom edge, it covered the legend chips for six seconds, and the legend is what shows the lines' values after you take an input out. On a taller screen (1440x1024, or a 12.9-inch iPad on its side), where the bar is in the page and not at the edge, it covered the bottom of the bar and some of its controls. The rail is empty between its links and its menu button and the page never goes under it, so nothing is covered at any of the sizes measured. The same goes for the other messages on this page ("Saved Path A", a failed save).
- **Where there is no room for it the message stays where it was.** Under 1024px wide the rail is icons only, so the message is centred as before; the phone has no stars and keeps its message above the bottom bar (11px clear of it, as before).

## October 2026 (typing in the levers bar on a laptop screen)

Measured at 1200x800, 1280x800 and 1440x800, where the bar is held to the bottom edge, in Chromium and in Safari's engine.

- **Clicking beside a figure no longer scrolls the page.** A click on the unit next to a lever's number (the euro sign, "yrs", the percent sign) made Chrome scroll the page 309px, though the bar was on screen, and the top of the chart went out of sight. The click now puts the cursor in the field and leaves the page where it is, as a click on the digits always did.
- **The bar stays one row while you type.** With the net worth at 15 characters (5.675.259.434 € after typing 5000000 a month) the result's column widened, the fifth lever wrapped to a second row at 1200px, and the bar grew from 99px to 178px, up over the chart's axis and legend by 60px. The levers now share the room that is left, and a figure that is wider than its column is cut off with an ellipsis. Nothing changes at the figures a plan has now (8.179.020 € is 160px, as before).
- **Removing a lever with the keyboard no longer jumps the page in Safari.** Focus moves to the next star in the bar, and Safari scrolled 249px to reveal it.

## October 2026 (what the touch round left, and Undo from the keyboard)

- **A star is tapped from 44px.** The tap area round a star in the inputs panel and in the bar was 46px by 34px, so a thumb a little above or below it missed. It is 44px high now with nothing moved: in the panel it is the height of the star's own row, and in the bar it goes up, since below the star is the figure it belongs to and a tap on that must not take the lever out of the bar.
- **The plan start date is 44px tall on a touch screen.** It was 40.8px, the one field in the inputs panel under a finger's size. The text stays in the middle of it.
- **Alt+Z takes a removed star back from the keyboard.** The Undo button in the toast is the last stop in Tab order, so someone who removed a star with the keyboard could only reach it after tabbing through the whole page. While the toast is up, Alt+Z puts the input back where it was, from wherever focus is and without moving it; the toast says so, in words for a screen reader and as a small key beside Undo for a mouse (a touch screen, with no key to press, shows only Undo).

## October 2026 (why Save is off, on the phone)

- **The phone says why Save is off.** With a scenario's name cleared, Save was greyed out and the reason ("Give the scenario a name to save it") was only a tooltip, which a finger never sees; a new draft's Save scenario had no reason at all. The words now sit on a line under the buttons, in the pinned Save and Discard row and in the scenario card, and go when a name is typed. The pinned chart and chips above do not move for it. The card's Save changes is also off for an empty name now, like the other two, instead of sending the edit to be refused.

## October 2026 (a first draft is not lost without a word)

- **Leaving Goals with an edited first draft asks first.** With no saved scenario, or after the one on screen was deleted, you could change every input and leave Goals or reload with no question, and the edits were gone. The question was only asked when there was a saved scenario to compare the edits with. A draft with nothing behind it is now compared with how it started: change an input and leaving asks ("The unsaved draft will be lost if you leave"), put it back by hand and it does not.

## October 2026 (a typed comma in a dollar format)

- **A comma typed into an amount or a percentage is the decimal mark in a point format too.** With US dollars (1,234.56), typing 12,5 into Monthly investing made $125 and 1,5 made $15, and a percentage typed as 5,5 read as 0%. The mirror of the typed point in a comma format applies: a single comma with one or two digits after it, and no point, is the decimal mark, so 12,5 is $12.50 and 5,5 is 5.5%. Three digits after it (1,500) are still a thousand and a half. This is in every amount and percentage field, and the file importers still read only a comma as the decimal mark.

## October 2026 (slow answers, a typed point and a lost connection, from a review of the wide page)

- **A point typed into an amount is a decimal point.** On a numeric keypad the point is the key there is, and with the default format (comma for decimals) typing 2500.75 into Monthly investing made 250.075 €, 12.5 made 125 € and 1.5 made 15 €. A single point with one or two digits after it, and no comma, now reads as the decimal mark: 2500.75 is 2.500,75 €. Three digits after it (1.500) and several points (1.234.567) are still thousands, and a point-decimal format such as US dollars is unchanged. This is in every amount field (transactions, budgets, settings, goals, check-ins). A typed percentage already read 5.5 as 5,5%.
- **The phone's Duplicate button makes one copy.** A double tap on a slow connection made two scenarios, and the phone opened whichever answered last over any edit made meanwhile. It now waits for the first copy like the wide screen's button does.
- **An answer that arrives late cannot undo a newer change.** After a slow reply to the inflation setting, the starred inputs could jump back to the old five on screen while the saved row was right; a slow Save landing after Use as my plan could leave nothing marked as the plan, and the reverse could bring back old values of a saved edit. A reply now changes only what its own write changed.
- **A star that was never sent no longer looks saved.** If the session went read-only while a star change was waiting behind another, the bar kept the unsaved list. It goes back to the saved one and says so.
- **Dropping edits brings back a hidden line.** Hide the saved line of the scenario you are editing from the legend, press Discard (or Save), and the legend listed it dimmed beside "(editing)", the same scenario twice. The hidden mark goes when the edits do.
- **Going offline in the middle of an edit says what the edit is worth.** The edit stays and keeps drawing on the chart, but nothing can be saved, so a note under the scenario tabs says that and that it is lost when you leave Goals or reload. The tab no longer says Edited, and the question asked before loading another scenario no longer says to save first.

## October 2026 (reading the lines on the Goals chart)

- **The pale scenario colours are drawn darker in the light theme.** Emerald, amber, cyan and lime were 2.2, 1.9, 2.1 and 1.7 to 1 against the chart card (3 to 1 is the floor for a line), so a path in one of them was thin and washed out. The colour you pick is kept; the line, its band and its key are drawn the same colour taken toward black just far enough to reach 3 to 1, and a colour that already has it (indigo, red, violet, pink) is not touched. The dark theme, where all eight already pass, is unchanged. This applies on the phone too.
- **The check-in dots are no longer amber.** They were the same amber as the third scenario's line, so a dot read as part of Path C. They are now the text colour.
- **The chart says what its dots and diamonds are.** The legend named the lines and nothing else. A line under it now names the check-in dots and the life events (money in, money out), each only when it is on the chart.

## October 2026 (nothing moves under the pointer on the wide Goals page)

- **The first edit no longer pushes the page down.** At 1280px the scenario row wrapped when Unsaved changes, Discard and Save appeared, and everything under it moved 40px. The row stays one line: the tabs give up width (names are cut, then the strip scrolls), and the Unsaved changes pill is drawn only from 1500px wide, since the tab already says Edited. A screen reader still reads it.
- **Pointing at a purchase year no longer grows the page.** The breakdown (start of year, return, down payment and so on) was added under the legend, which made the hero card 144px taller at 1440px and moved the cards and the bar below it. It now floats over the chart on the side away from the year you point at, and lets the pointer through. The phone keeps it under the legend.
- **The legend does not wrap when you point at the chart.** At 1200 to 1280px the chips fitted on one line until the values arrived, then wrapped to two and slid under the bar held at the bottom of the screen (26px under it at 1280x800). A chip now keeps room for its value, gives up some of its name before the row wraps, and shows the full name when you rest the pointer on it.

## October 2026 (the rest of the wide Goals page, for a finger)

Measured at 1032px with an iPad's touch emulation. Only a touch screen from 900px wide changes; a mouse and the phone layout keep their sizes.

- **The inputs panel is 44px a row.** The - and + buttons went from 26px to 44px square, and the fields (the amounts, the percentages, the years) from 26px to 44px tall. The panel is taller for it, 815px to 1001px with its columns across, and a star still sits on the first line of its label when the label wraps, which it was off by 5px on before.
- **A slider is 44px to press.** It was 17px tall and a touch anywhere in a slider's box moves it (checked in Safari on an iPad, a tap 17px above the track moved it), so the box is 44px while it takes 28px of the page. The thumb is the one the browser draws, about 23px wide on the iPad, and is not changed.
- **A lever's whole row of digits is 44px.** It was 30px. A bar of one row, from 1376px wide, is as tall as before; one that wraps to two rows (1032px) is 44px taller, 186px to 230px.
- **The chart's legend chips are tapped from 44px.** They stay 26px tall, so the chart does not move; the tap area reaches past them. Where the chips wrap onto a second line each has 34px, since the lines are 8px apart.
- **The scenario menu is for a finger.** Its rows went from 34px to 44px and the name field from 29px to 44px, and the colour dots from 20px to 28px with a 36 by 44px tap area. The menu is 40px wider (344px) to keep the nine dots in one row.
- **Life events, Save, Discard and Reset to defaults are 44px.** Add life event and Add were 24px, Cancel 28px, the remove cross 14px by 16px, Save, Discard and Reset 31px, and the help line under the page 34px.
- **Taking an input out of the bar says so, with Undo.** Pressing a star in the bar took the input out and the others moved up with nothing to say why, and on a touch screen the star's tooltip is not there. A message at the bottom, "Removed Real return from the bar", has an Undo that puts the input back in its place for six seconds. Where the bar is held to the bottom edge the message sits above it.
- **Save says why it is off.** With no name, Save changes (and Save scenario for a draft) showed the reason only as a tooltip, which touch never shows. It is written beside the button now. The phone's narrow row keeps the tooltip.

## October 2026 (leaving Goals with unsaved edits)

- **Leaving Goals with an unsaved edit asks first.** Typing 900 over Monthly investing, pressing Dashboard and coming back to Goals showed 500 again with nothing said. Pressing any other section, in the side rail or the phone's bottom bar, now asks "Leave without saving?" and says that your changes to the scenario (or to the unsaved draft) will be lost. Stay closes the question and leaves everything as it was, with focus back on the button you pressed (Escape does the same); Leave goes to the section you pressed. In a read-only session the question says the changes cannot be saved instead of suggesting a save.
- **It does not ask when nothing would be lost.** Pressing the section you are already in, moving between Plan, Progress and Assumptions (which keep the edit), and leaving while a save is on its way do not ask. Switching to another scenario tab asks the same question as before.
- **Reloading or closing the tab with an unsaved edit gets the browser's own warning.** That also covers Back and the Navigate menu's links to other apps, which leave the page and cannot show this one's question. It is only there while an edit is unsaved.

## October 2026 (headline figures on the wide Goals page, from a review of it)

- **The FI year counts the invested portfolio, as the milestones do.** It used the net worth, house included, so a plan with a house said "Financial independence: year 0" beside a 1,0M milestone, the same amount as the FI target, ten years off. A withdrawal rate draws on what can be sold and spent, which a house is not, so the FI year and the drawdown chart's starting balance now use the portfolio.
- **The bar shows the invested part of the net worth when there is a house.** A plan with a house read 9,0M in the bar and 4,4M at the end of its line, with nothing to say why. The bar adds a line, "4.388.000 € invested", when the two differ at the horizon.
- **Purchase year 0 is called "Already own".** "Now" read like a purchase still to be paid for, but year 0 takes nothing out of the portfolio and counts the house from the start. The bar, the panel, its hint and the comparison table say "Already own", and a purchase year past the horizon says "past horizon", since the chart never reaches it.

## October 2026 (labels and numbers on the Goals charts, from a review of the wide page)

- **"Years to milestone" says how far it looked.** A milestone not reached was always "40+", though the search stops at the scenario's own horizon: on a 30 year plan a milestone reached in year 32 read "40+", and with the horizon at 45 the same cell read "32y". It now says "30+" or "12+", the horizon it was looked for over.
- **A copy and its original are two names in the tables.** Both tables cut a name at its colon, so "Path A: Invest only" and its copy were two rows both called Path A, told apart only by a swatch. A row keeps its full name when another scenario would be given the same short one.
- **The composition chart's house is its value, not its equity.** The legend and tooltip said "House equity 4,0M" and "Mortgage owed 3,2M" for a house with 0,8M of equity, and the hint took the mortgage off twice if read as written. The tooltip also uses the legend's names now.
- **No FI drawdown where FI is never reached.** The card said "not reached in horizon" and still drew a balance climbing from the target, 1,0M to 3,9M for a plan worth 907k at year 30. It now says so and draws nothing.
- **Compact amounts use your decimal mark.** The axes, the legend and the tables wrote "8.2M" beside "8.179.020 €" and "4,0%", where a point means thousands; it is "8,2M" with the default format. 999,600 printed as "1000k" and is now "1,0M".
- **The purchase breakdown says when it is in today's money.** In the Nominal view the legend above it shows inflated values and the breakdown does not ("Path C 703k" over "End invested 637k"), so it says so.

## October 2026 (editing scenarios, from a review of the wide page)

- **A scenario saved elsewhere is no longer written back over.** After a refresh that brought back a scenario another device had re-baselined, the editor went on with its older copy: the tab showed Edited with no edit made, the bar showed the old start balance, and Save wrote the whole copy back over the new values. The editor now puts your own edits on the new row as it arrives, and Save writes only the keys you edited.
- **A double press makes one copy.** Two quick clicks on + Duplicate (or on Save scenario with no saved scenarios) made two scenarios on a slow connection; the button is held until the first is made. The new scenario also opens only if you have not touched anything meanwhile: an edit made, or another scenario opened, while it was being created used to be dropped without a word when it landed.
- **Copies are told apart.** A copy of a copy counts on past the ones that exist ("Path A (copy 2)", "(copy 3)"), and a draft saved as a new scenario gets a colour no scenario has, where it kept the one it was loaded with and drew two lines alike.
- **The inputs panel keeps the value when you type nothing, or text, over it.** Clearing the House price and tabbing out set it to 0, clearing the mortgage term set it to 1 and "abc" in a percentage set it to 0%. The panel's fields, and the percentage stepper in Settings and the Nominal preview, now put the value back, as the bar's already did.
- **The bar's percentage field is tidier.** A typed 1,1 is stored as 0.011 and not 0.011000000000000001, which made a scenario read as edited with identical figures; Escape drops what was typed; and on a touch screen a figure is selected as it takes focus, so typing replaces it where a tap left the caret at the end and typing 5 into 1.000.000 made 10.000.005.
- **The panel says what a house bought now does.** Moving the purchase year from Never to Now added about 4.6M to the net worth (8.2M to 12.8M in the demo) with nothing to say why. A purchase now takes nothing out of the portfolio later, which reads the starting balance as what is left after buying; the panel now says so under the purchase year.

## October 2026 (a finger, a keyboard and forced colours on the wide Goals page)

- **The switches on the wide page are 44px tall on a touch screen.** The Plan, Progress and Assumptions switch, the Nominal and Purchasing power switch and the window pickers were 22px, the smallest things on the page and the ones used most. Measured at 1032px with an iPad's touch emulation, all 13 went from 22px to 44px (the scenario tabs were already 44px); under 900px, the phone, is not changed.
- **A table that scrolls sideways can be reached from the keyboard, and shows there is more.** Scenarios side by side is wider than its card at 900 to 1100px, so its Monthly column was out of sight with nothing to say so, and in Safari a scroller that cannot take focus cannot be scrolled from the keyboard. Both tables are focusable named regions with a shadow on the side that has more, and a scenario's name is the row header of its row, so a screen reader can say whose figure it is on.
- **A chart says how to step through it from the keyboard** (the left and right arrow keys, Home, End and Escape), as its description for a screen reader. The values are not read out as they change; that needs a screen reader to judge.
- **The chart keys keep their colours in forced-colours mode.** In Windows High Contrast the legend chips and the dots beside the table rows were white on white and the lines had no key.
- **Discard and Delete can be read in the dark theme.** White on the dark theme's red was 2.8:1; the theme now says which text goes on a solid danger fill (6.8:1 in the dark theme) and the button takes it.
- **The note under Where you are today is not faded.** At 11px it was 4.2:1 in the light theme, the only text on the page under 4.5:1.
- **Rent vs buy says it is not the plan's net worth.** It is the two choices on their own, without the starting portfolio and contributions, so it will not match the figure in the bar.

## October 2026 (Goals on a tablet, and for assistive technology)

- **Every percentage stepper, slider and button says which input it belongs to.** Each was announced as "Annual return percentage" with "Increase percentage" buttons, and the levers bar's sliders as "Real return slider". They now carry the input's name, a percentage slider reads out "7,0%" and the purchase year slider "Year 4", and a purchase year past a shortened horizon stays on the slider's track instead of being drawn at its end.
- **The "years to milestone" colours can be read.** White text sat on the yellow, orange and red cells (1.3 to 2.8 against the background) and dark text on the dark green of "now". Only "now" is white now, and every other cell has at least 6.8.
- **The bar's controls are bigger for a finger.** On an iPad the scenario tabs, the options button and "All inputs" are 44px tall, a star takes a tap from 46px across, and a tap beside a lever's digits puts the cursor in it. Without a hover the figures carry a faint line so it is clear they can be typed over.
- **A star no longer looks removed when it is not.** On a touch screen the star that took the place of one just taken out of the bar drew itself as an outline, because the screen kept the hover on the spot where the finger had been.
- **A tap outside the scenario menu closes it on a touch screen.** It stayed open, and opening it raised the keyboard over half of the page; the menu now takes the focus itself and the name is a tap away.
- **Focusing the bar's controls no longer scrolls the page.** In Safari each Tab or Enter on one of them moved the page up by the bar's height, and in Chrome on a 1280x800 screen pressing a star scrolled it 366px and left the bar mid-page. "All inputs" also opens with its panel clear of the bar when pressed from the keyboard, where it had opened with its first 111px under it.
- **"+ New" is "+ Duplicate"**, which is what it does, and duplicating a copy gives "Path A (copy 2)" instead of "Path A (copy) (copy)".
- **Milestone lines that would run together are left out.** The 100k to 1M lines of a plan past its first milestones drew as a dashed smear along the bottom of the chart; a line is drawn only if it is at least 8px from the one above.
- **The bar's "nothing is starred" message sits in the middle of the bar** instead of at its top edge.

## October 2026 (room on the wide Goals page)

- **A laptop screen now holds the whole chart and the levers bar at once.** The chart starts 94px higher (273px down at 1280px wide instead of 367px), so the chart, its legend and the bar fit a 1280x800 screen with the bar held to the bottom edge, where before the bar would have covered the chart's bottom and so was left below the fold on anything under 896px tall. The bar is pinned from 800px tall now.
- **The title and the view switch are one row.** Goals, with Plan, Progress and Assumptions at the right, take the height one line used to. The phone is unchanged.
- **The chart card's header holds the Nominal and Purchasing power switch, beside the window buttons.** It was at the foot of the card, below the summary box, where on a laptop the bar sat over it.
- **The summary box is gone from the wide chart.** Its net worth was the levers bar's figure a second time, now labelled "Net worth in 30 yrs" in the bar, and the year of financial independence and of the next milestone are one line under the legend. The phone keeps its summary box.
- **The marks on the chart are explained.** A note under the legend says that the dashed vertical lines are purchase years, why a purchase dips the line, and what the shaded band is: the line you are editing at a real return three points either side (4,0% to 10,0% at 7%), which nothing said before. It replaces the paragraph above the chart on a wide screen and is under the legend, so the page does not move when a year is hovered.

## October 2026 (fixes to Goals on a wide screen)

- **"All inputs" shows you the inputs.** On a laptop-height screen the panel opened below the bottom edge and nothing seemed to happen. It now scrolls up under the header as it opens, and a panel that opens higher up leaves the page where it is.
- **The bar no longer covers the bottom of the chart.** On a 1280x800 screen it hid the year axis and, on shorter windows, the legend that gives the chart's values. It is held to the bottom edge only on a screen at least 1200px wide and tall enough to leave the chart above it (800px, since the page was made shorter: it was 896px); on a shorter one it stays in its place in the page.
- **Deleting the scenario you are editing leaves a draft you can save again.** The tabs showed nothing selected and the legend still called the deleted scenario "(editing)". Its numbers now stay on screen as an Unsaved draft.
- **Passing through a lever no longer changes it.** Tabbing through a real return of 4.25%, shown as "4,3", wrote 4.3% back and moved the plan's end net worth. A lever now changes only when you type in it, shows its value again afterwards, and ignores an empty or non-numeric entry instead of turning it into zero (or one year, for the horizon). A comma now works as the decimal mark of a percentage whatever the locale.
- **Keyboard focus stays put when you press a star.** It used to fall to the top of the page. It now moves to the star that takes the pressed one's place, or to the "All inputs" button when none is left.
- **"Years to milestone" shows every column.** On a 1280px screen the 1.0M column was scrolled out of sight with nothing to say so. The table now has a row of its own across the page, and the other six cards are split three and three so the two columns end close together.
- **The stars say what they do.** Resting on one shows what pressing it does, and a filled star shows the outline it is about to become. The area that takes a click is 24px square instead of 18px, the filled star in the light theme is dark enough to read (3.8:1 against the card, from 2.8:1), the ones held back are easier to see, and the stars in the panel sit on the middle of their label's first line instead of 3px above it.
- **A session that cannot save has no stars in the inputs panel.** The bar already had none, and the panel's were a row of buttons that did nothing for the keyboard to stop on.
- **Starring an input no longer takes its explanation with it.** What the purchase takes from the portfolio, the note that the mortgage rate and house appreciation are nominal, and the formula for the FI target stay on the page while an input they are about is still in the panel (the purchase figure always stays).
- **A scenario cannot be saved with no name.** Clearing the name and pressing Save said "Saved" and left a tab with nothing on it. Save is now disabled, with a tooltip saying why, while the name is empty, and the service refuses it too. The wide screen's button says "Save changes".
- **A long scenario name is cut short in its tab.** A 78 character name made a tab 680px wide and pushed the buttons onto a row of their own. A tab is at most 22rem, the name ends in an ellipsis and its tooltip has all of it. The "Unsaved changes" pill lines up with the buttons beside it, where it sat 9px higher.
- **The levers show the currency sign where the currency puts it, and say "1 yr".** A dollar amount read "500 $" beside a result of "$8,179,020", and a one year horizon read "1 yrs".
- **The levers bar scrolls with the page below 1200px wide.** There the five levers wrap to two or three rows and the bar is 186px tall, a quarter of a 768px screen, which stayed stuck over the page the whole time it was scrolled.
- **Taking the first star out no longer moves the panel.** The row above the columns was 15px shorter without the "Reset to defaults" button than with it. The bar's net worth also says in a tooltip that it is in today's money.

## October 2026 (Goals on a wide screen)

- **Plan is one column on a wide screen.** The 300px side panel with its own scroll is gone, and with it the second scroll position to keep track of. The scenario row, the chart across the page, the inputs and the detail charts follow one another down a single scroll. The chart is about 1,130px wide on a 1440px screen instead of 588px, and 330px tall instead of 300px.
- **The inputs a plan is mostly tuned with sit in a bar under the chart.** Monthly investing, real return, horizon, the year you buy a house and the starting balance are in a row beside the net worth they move. Amounts and the horizon are typed over, and the percentages and the purchase year keep their sliders. On a screen at least 1200px wide and 800px tall the bar is held to the bottom edge until the page scrolls up to its place, so it is in sight on a first load, and it sticks under the header once the page has scrolled past it. On a shorter screen it stays in the page so it does not cover the chart, and on a window under 1200px wide, where five levers no longer fit one row, it scrolls with the page instead of sticking.
- **You choose which five inputs are in the bar.** Each lever has a star that takes it out of the bar and puts it back in the panel, and each input in the panel has a star that puts it in the bar, at the end, up to five. A full bar holds the other stars back and says why, and "Reset to defaults" brings back monthly investing, real return, horizon, the purchase year and the starting balance. The choice is kept with your settings, so it follows you to another device, and a session that cannot save (offline) shows the bar as it was saved without stars to press.
- **Every other input opens from "All inputs".** The panel folds open under the bar in as many columns as the width holds: Portfolio, Housing, Financial independence with the plan start, and Life events. An input that is in the bar is not in the panel as well.
- **A scenario is a tab.** The tabs show which one is your plan and which has unsaved edits, and the open tab follows the name as it is typed. Arrows move between tabs and Enter opens one, so the question about unsaved edits is not asked for every tab the arrow passes. "+ New" makes a copy of the open scenario. Rename, colour, use as my plan, duplicate, delete, save as new and keep these edits as a draft are in the menu at the end of the row, which opens with the name field ready. The old chip's eye is gone: the chart's legend, which already did the same, hides and shows a line.
- **The detail charts are two columns of cards.** Each column stacks its own cards, so "Where you are today" is no longer stretched to match the chart beside it. The All charts and One chart switch went with the old layout, since there is one arrangement.
- **The chart's legend is a row of chips with their values** on a wide screen, instead of one row under another with each figure far from its name. The Nominal and Purchasing power switch sits beside the summary figures.
- **Progress and Assumptions keep the page width they were laid out for.** Only Plan takes the wider page. The phone is unchanged.
- **A scenario with a shorter horizon no longer drops to zero on the chart.** Giving the scenario you are editing a 60 year horizon drew the saved 30 year paths falling straight to nothing at year 30, which read as the portfolio being wiped out. Each line now ends at its own horizon, the legend shows a dash for it in a later year instead of 0, and the tooltip on a phone leaves it out. This holds on the phone chart too.

## October 2026 (section tabs)

- **A tapped section leaves a little air under the row.** Totals, Cash and Year in Analytics put their first line half under the row, and every other section, and each Goals view on a phone, touched it. They now stop 8px under it, as the Scenarios chips do.
- **The first heading in Settings and in Analytics' Summary sits closer to the row.** It no longer adds a margin of its own above it, so at the top of the page it is 16px under the row instead of 40px, the same distance as the first line in the other sections.
- **The Analytics and Settings sections stay under the header.** The Summary, Totals, Cash and Year row on a phone, and the Preferences, Setup, Account and Data row in Settings, are stuck under the header as you scroll, as Goals' row is, so changing section from deep in a long page no longer means scrolling back to the top. A section you have not been in opens at its content, just under the row, tapping the one you are on goes back up, and a section you left comes back where you left it. The row is 44px high on a phone and is announced to a screen reader as tabs over one panel. "Preferences" now fits whole on the narrowest phones. On a desktop the Settings row stays put too, at its old height.
- **Goals no longer leaves a gap at the foot of the page on a tablet in portrait.** From 768px the rail replaces the bottom bar, but Goals still kept focus and jumps 72px above the bottom edge up to 899px, for a bar that was not there.
- **Keyboard focus stays clear of what is pinned on every page.** Tab and Shift+Tab scrolled a control only to the edge of the screen everywhere but Goals, which could leave it behind the header or the bottom bar. In Transactions it could also be behind the filter bar or the day heading stuck under it. The page now keeps focus clear of them.

## October 2026 (Goals on a phone)

- **One row to move around Goals on a phone.** Chart, Adjust, Progress and Assumptions are a single row under the header that stays put as you scroll, so changing view from deep in Adjust no longer means scrolling back to the top. A view you have not been in opens at its content, just under the row, and tapping the one you are on is a quick way back up. Wide screens keep Plan, Progress and Assumptions. The row is announced to a screen reader as tabs over one panel.
- **The pinned chart in Adjust sits flush under the row.** It used to tuck 5px under the header.
- **Chips in Adjust jump between its sections.** Portfolio, Housing, FIRE, Tracking and Events sit under the pinned chart. Tapping one scrolls to that section, opening it if it was closed, and the chip for the section you are reading is marked as you scroll. The last sections cannot always reach the top of a short page, so a chip you tap stays marked until you scroll for yourself. On a narrower phone the row scrolls sideways.
- **Adjust opens at its controls.** The first time you open it, Adjust scrolls to the first section under the chart, instead of leaving you at the cards above it. Tapping Adjust again takes you back up to those cards.
- **A view comes back where you left it.** Going back to Chart, Adjust, Progress or Assumptions puts the page where it was, instead of at the top of the view. That holds when a link took you away, such as "Open Assumptions" in the Nominal note or "Set up accounts" on an empty Progress, and Adjust comes back with the same sections open.
- **Chart leads with the chart.** On a phone the projection chart comes first in Chart. The intro and glossary moved below the charts and controls, so the chart is no longer a screen down.
- **Plan opens on the chart on a wide screen too.** The projection chart leads the right-hand column, above "Where you are today", so it and the scenarios share the first screen on a laptop or a tablet on its side. The intro and glossary moved to the end of the sidebar, under the controls whose words they explain, instead of leading the page.
- **The pinned chart in Adjust says where its line ends.** A label such as "Year 30 · 1.2M €" sits at the top left of the chart, or at the bottom left when the line runs along the top, so a slider can be judged without reading the axis. A screen reader hears the same figure in the chart's name.
- **Save and Discard are in the chip row in Adjust.** Edits to a saved scenario can be saved or dropped from beside the chips, without scrolling up to the scenario card that holds those buttons. Save is named after the scenario, both buttons are held while the write is in flight, a save confirms with "Saved" and the scenario's name, and focus moves to the marked chip when the buttons go. The text on Save is dark enough to read in the dark theme, where white on its light blue was 2.2:1.
- **Adjust scrolls away on a short screen.** On a phone on its side, or with large text, the pinned chart and chips would leave almost no page between them and the bottom bar, so they scroll with the page and only the view row stays.
- **Keyboard focus stays clear of what is pinned.** A control that takes focus is scrolled out from under the header, the view row, Adjust's chart and the bottom bar, and a field in Adjust is kept clear of the chart when the on-screen keyboard arrives.
- **Segmented controls take the arrow keys.** Each is one Tab stop, on the selected option, and the arrows move between options (wrapping at the ends) while Home and End jump to the first and last. A row of tabs takes only Left and Right, so Up and Down still scroll the page. Alt, Ctrl and Cmd with an arrow are left to the browser, so Alt+Left still goes Back. Tab from the Filters sheet's date scope now stays in the sheet, instead of moving on to the page behind it.
- **"Set up accounts" lands on the accounts.** On an empty Progress the button opens Assumptions at the Wealth accounts card, as the Nominal note's link already did for the assumed inflation.
- **Goals' Setup view is now called Assumptions.** It holds the milestones, the wealth accounts, the cash reserve and the assumed inflation, and shared its name with Settings' Setup. The Nominal note, the glossary and the empty Progress card point to it by the new name. Earlier entries below still say Setup.

## October 2026 (marking a card statement paid)

- **A due card on the dashboard has a "Mark as paid today" button.** One tap marks the statement paid and dates it today, as the Due pill in the sheet used to. To use another day, tap the row and pick it before marking it paid. The button shows only while a statement is due and has something to settle, and not in Settings, where every month of every card is listed.
- **A statement row shows at a glance whether it is due or paid.** The word is amber when due and green when paid, instead of the muted grey of everything around it, on the dashboard, in Settings and in Transactions. A screen reader now hears the status and the amount along with the name.
- **A statement row you can tap shows a chevron.** Nothing marked these rows as something to open. A statement with nothing to settle has no chevron, since there is nothing to open.
- **The card statement sheet has buttons, not a pill to tap.** The small Due/Paid pill was also the control, and it was labelled with the state the statement was in rather than what tapping it did. A due statement now shows a date field, set to today, and a "Mark as paid" button that saves and closes the sheet. A paid one shows its date and a "Mark as due" button. A save that fails now says why in the sheet and leaves it open.
- **The Transactions statement sheet shows a new paid date straight away.** It used to jump back to the old date until the sheet was reopened.

## September 2026 (one chart tooltip at a time)

- **Opening one chart's tooltip now closes another's.** Charts stacked on the same screen, such as Progress's net worth history above the check-in history, or Analytics' monthly and year-to-date charts beside the category pie, could each have their tooltip open at once. Tapping or hovering a chart now closes whichever other one was open.
- **The composition chart's legend now shows live figures for the focused point**, the way the main projection chart's does, instead of only naming the three series with a fixed colour key.

## September 2026 (chart readability)

- **The Y axis fits the lines.** The projection chart no longer stretches to the uncertainty band's upper edge or to the other view's height, so the lines fill the plot and can be told apart; a band that runs higher is clipped at the top. Purchasing power and Nominal each fit their own axis, so switching between them rescales. On every chart the axis now stops at most 8% past the data, and the income and expense charts follow the same rule.
- **A far-off FI target no longer stretches the chart.** It follows the same rule as the milestones, in every window: left off the axis when the plan does not come near it, and marked with an arrow and its amount on the chart's top edge. The axis labels are also held to what the chart's height can show, so the small pinned chart no longer crowds them.
- **Long scenario names wrap** in the projection legend (and the purchase breakdown title, and the category names beside the pie) instead of being cut off, and the plan from today shows its figure at the last year (it stopped a fraction of a year short), with a dash before the check-in.

## September 2026 (the plan from today)

- **The plan as it stands from your latest check-in**, without re-baselining. A dotted line in the plan's colour on the portfolio projection from the check-in on, a "from today" row under the plan in the comparison and milestone tables (years counted from the check-in), a second date for each unreached milestone on Progress, and a second FI year on the dashboard card. The plan line and ahead/behind keep their baseline; this says what happens now from the balance actually there.

## September 2026 (chart tooltips on a phone)

- **A chart's tooltip opens on the side of the chart with more room**, above or below it, and stays there while you slide along the chart. It is laid over the page instead of sitting in it, so it takes no space, the chart never moves and nothing scrolls to reach it. The income and expense charts, and the composition, FIRE, rent-versus-buy and savings-rate charts, do this. The main projection chart and the category pie only ever go above theirs (the main one had no tooltip before this at all, its values were only in a legend below it), since each has its own always-shown legend to fall back to instead of a second readout below the chart. Wide screens keep the tooltip at the pointer. A tooltip too tall for the room on either side, such as the purchase breakdown on a small phone, goes where less of it is cut off, and scrolls its own rows rather than losing them under the header or the tab bar.
- **The tooltip stays with its chart as you scroll.** It sits against the chart's edge and moves with it instead of following the screen, so it is not left over the next card once the chart has gone. It moves to the other side of the chart when the page scrolls and there is no longer room for it, and it is not shown while its chart is mostly off screen. Scrolling does not close it, since the breakdown may sit below the fold; a tap outside does.
- **The main projection chart's legend always shows its figures.** The tooltip above the chart is only an extra readout for while the legend has scrolled out of view; it never makes the legend itself hide or show anything.
- **Tooltip rows carry the colour of their series**, as the Progress charts already did: the composition, FIRE, rent versus buy, savings rate and main projection charts showed plain text, with the colours only in the legend.
- **Negative amounts are compact too** (-5.0M, not -5.000.000,00). The Composition chart's lowest tick, the mortgage below zero, lost the start of its label. The same form now applies wherever an amount is negative, such as the behind-plan figure on the summary card, which used to print to the cent while the ahead figure was compact.

## September 2026 (comparison table and chart tooltips)

- **The comparison table reads at a year.** The same 5Y, 10Y and 20Y windows as the hero chart, or each path's horizon as before; a path whose horizon is shorter says so in the cell. A loaded, unchanged scenario is listed once, as the chart draws it, and a long name runs to two lines with the full name on hover; the milestone table follows both.
- **The Progress snapshot says what pace has been kept**: the monthly average invested since the plan started against the monthly figure the plan assumes, and a typical month beside it when a lump sum has pulled the average away from it.
- **Hiding a scenario keeps its place in the legend** instead of dropping to the bottom.
- **Chart tooltips.** A finger sliding along a chart keeps the nearest step lit instead of blinking out between steps; a scroll that starts outside the chart no longer closes the tooltip, only a tap does; on a phone the tooltip scrolls into view when a chart at the bottom of the screen opens it below the fold; and the Progress charts name the nearest reading, with its date, from a step that has none of its own.

## September 2026 (wealth follow-ups)

- **The plan is in today's money, and Progress compares like with like.** The projection, the FI target, the milestones and the comparison table are real; a check-in is a balance in the money of its day, so on/off track, "Actual vs plan" and the measured return take the assumed inflation off it before setting it against the plan. That is one setting, 2% until you change it, in Setup beside the cash reserve target; every Goals view uses it. The hero chart opens on Purchasing power, and its Nominal view inflates the plan and its band at the same rate, and can preview another rate without saving it, with a note pointing to Setup for changing it for real; the FI and milestone lines are only drawn in today's money.
- **Withdraw.** Money taken out of the portfolio (a sale to cash, a dividend paid out) is recorded as a negative investment. The goals pace counts only what went in, and the measured return chains across check-ins and counts what came out.
- **Milestones and accounts live under Setup**, with an optional target date for a milestone, and Progress says whether you are on track, late or overdue for it.
- **A cash reserve target**, in months of spending, set under Setup; Progress says how many months your cash accounts cover.
- **Re-baseline from Progress** asks first and says what it will change: the new start, the start it replaces, the monthly investing a growing contribution has reached, and where each life event and the house purchase land. Events already behind the new start are dropped, since their money is in the balance.
- **A check-in nudge** on the dashboard once the last one is a month old, and a hint to re-baseline when the gap to the plan has held still for half a year.
- **The scenario comparison table, shorter windows on the history chart, and horizon windows with a legend that hides lines on the hero chart.**
- **Housing is in today's money too.** The mortgage rate and house appreciation are nominal, as quoted; the plan takes the assumed inflation off both.
- **Fixes.** A new account's check-in field starts empty instead of "0,00" (typing appended to it); an unknown scenario id from a stale tab no longer leaves you with no active plan; switching scenarios from "Unsaved draft" asks before dropping edits; a failed cash reserve or re-baseline save says so instead of looking saved; a CSV import names the line it refused.

## September 2026 (correctness pass)

Mostly fixes to things the app was getting quietly wrong rather than new ground.

- **A sent expense report stops changing after you send it.** Reports were recomputed from live rows every time you opened one, so editing or deleting a covered transaction afterwards silently rewrote your record of what you had submitted. What a report covered is now stamped when it is settled, and a report whose rows have since moved says so instead of redrawing itself.
- **Bulk actions report what happened, not what you asked for.** Deleting five rows where one had already gone elsewhere still said "Deleted 5". The count now comes from the server, and reads "Deleted 4 of 5" when they differ.
- **Settling several transactions no longer half-succeeds.** If one of them had already been settled by a different reimbursement, the others were committed before the conflict was raised, so you were told the whole thing failed while part of it had gone through. Every row is checked before any is written.
- **Reimbursement failures say something true.** The old message claimed nothing had been recorded even when a refund transaction existed, which invited you to create a second one. There are now three messages for the three things that actually happen.
- **The purchasing-power toggle stops overstating your progress.** Switching to real terms deflated the projection line but left the check-in dots at nominal values, so a scenario you were exactly on track for could read as far ahead of plan.
- **Future-dated wealth check-ins are refused**, on the phone as well. The date field had been trusting an HTML attribute that iOS Safari ignores outright.
- **Bulk edit uses your budget rollover day** when it prefills the budget month, instead of the calendar month, so it no longer assigns a month a single edit never would.
- **Exported CSVs cannot execute.** A description beginning with `=` or `+` is neutralised on the way out and restored on the way back in.
- **Installments stay visible and say when one is paid.** The Installments card sat behind the same one-day "due soon" gate as the guessed recurring bills, so a declared plan vanished until its payment was nearly due, and again as soon as it was logged. It now shows every plan's payment for the viewed month as Due or Paid, with the real payment date.
- **A finished plan closes itself.** A plan stayed active after its last payment until someone pressed Complete. It now completes when the final installment is recorded, and plans that had already finished were closed out in one pass.
- **Paid no longer overstates a card charge.** An installment on a credit card read Paid the moment it was logged, even while its card statement was unpaid and the same charge read Forecast in the list. The Installments card and the plan progress line now say Forecast too.
- **Credit-card installments create themselves.** Nothing tells the app a card charged this month's installment, and it is a certainty from the day the plan is made, so the first time you open the app after a month comes due, that month's installment is added for you. Missed months are all added at once, oldest first. Debit-card plans stay manual, because logging one is the only sign the money left the account. It counts a month as due by your budget rollover day, not the calendar.
- **Installment dates follow the month the charge posts.** If you count a charge in the month its card bill is paid, a first installment dated in August and counted in September was followed by one dated and counted in October, a month late and in the future. The gap is now read from the plan's first installment, so the second is dated in September and counted in October.
- **Installment rows are easier to read.** Each row used to run its whole story together in one dotted line. On a wide screen it is now a table with column headers (plan and position, Debit or Credit, last payment, amount, status). On a phone it is two lines, and three below 375px so the name still fits. The status is a single pill with the date inside ("Due 12 Jun", "Forecast for Jun", "Paid 4 Jun"), so a credit-card installment no longer shows Paid and Forecast together, and once its statement is paid it shows the day you recorded paying it instead of the day of the charge. Manage plans uses the same words. Pill text is also darker in the light theme, where it was about 2.3:1 against its tint and is now above 5:1.

## July 2026 (follow-ups)

- **Budget month on transaction rows.** Every row now carries the budget month it is charged to, so filtering across months (investments over a year, say) no longer loses track of which month each row belongs to, and the "31 Jul charged to the Aug budget" rollover reads straight off the row. The month sits under the amount, alongside the `Forecast` badge, which gives the category and account names the full width of the row and lines the months up in a column down the right edge. Every row is the same height at every screen width.
- **Readable milestone matrix.** With named milestones the years-to-milestone table used to squeeze every column into an equal sliver and let long labels overlap their neighbours. Columns now size to their content and the table scrolls sideways with the scenario names pinned. Headers stack the name over the amount, with the full name and reached date on hover.
- **Named milestones show their amount too.** Previously a name replaced the amount, so "Coast FI" gave no sense of the target. Named milestones now read "Coast FI (150k €)" throughout the Goals tab.

## July 2026 (Goals & Wealth Management overhaul)

### Goals tab — Plan view

- **Scenario editor now exposes previously hidden engine controls.** Contribution growth, mortgage rate, mortgage term, and house appreciation are available as sliders and inputs in GoalControls (previously engine-only constants). Home carry rate remains an engine default for now.
- **Uncertainty band on the hero chart.** A shaded band around each scenario's projection shows the ±3 pp return spread, making "good year vs bad year" visible without Monte Carlo.
- **Life events.** Add one-off cash flows (inheritances, car purchases, etc.) to any scenario with a year, amount, and label. Events appear as diamond markers on the chart and are stored per-scenario in the DB.
- **Nominal vs real display toggle.** Switch the hero chart between inflation-adjusted (real, default) and nominal values. Uses a 2% ECB-target inflation rate; check-in actuals are also scaled so they stay aligned with the projection.
- **FI target reference line.** When annual spend and a safe withdrawal rate are set, the FI number (annual spend ÷ SWR) appears as a reference line on the hero chart automatically.
- **Custom milestones.** The €100k–€1M ladder is no longer hardcoded. Edit your own list from the Goals tab's Progress view with optional names ("House deposit", "Coast FI") in place of bare amounts, up to 12 entries. Existing setups keep the old ladder until changed. Milestones your check-ins have already passed are marked as reached in the matrix and listed on the Progress view with the date they were first observed. Chart reference lines now scale to the projection, so an aspirational milestone far above the plan no longer flattens the chart.

### Goals tab — Progress view (new)

- **Plan / Progress segmented view.** The Goals tab now has two views. Plan is the existing projection lab; Progress is new.
- **Wealth accounts.** Create named accounts (investment, cash, other asset, debt) in the Progress view to track net-worth components by market value separately from expense categories.
- **Wealth check-ins.** Log a dated snapshot of each account's market value. Check-ins are stored per-account and per-date; the full history is visible as a timeline.
- **On/off-track status.** After setting a plan start date on a scenario, each check-in compares actual invested balance to the scenario projection at that date and shows how many months ahead or behind plan you are.
- **Actuals overlay on the hero chart.** Check-ins appear as scatter points on the Plan-view hero chart so projected vs actual is visible in one place.
- **Dashboard badge.** The GoalsCard on the dashboard shows the on/off-track status from the latest check-in.

### Goals tab — Mobile (new)

- **Sticky "Adjust" button on mobile.** On narrow viewports the GoalControls panel is replaced by a sticky button at the bottom of the Plan view that opens a bottom-sheet overlay, keeping the chart in view while adjusting sliders.

### Transaction form

- **Inactive category warning.** An amber "This category is inactive" label now appears below the Category picker when the selected category is no longer active — easier to spot than the "(archived)" suffix in the dropdown.

## July 2026 (onboarding wizard re-entry fixes)

### Setup wizard

- **Finishing re-entry no longer reopens "add a transaction."** That only happens on a genuine first
  run now; re-opening the wizard from Settings to tweak currency or accounts just closes it.
- **Opting into an extra debit account on re-entry no longer silently changes your default account.**
  `settings.defaultAccountId` is only seeded by the wizard when nothing was configured yet.
- **Categories step no longer blocks re-entry at zero selections.** Presets default unchecked when
  you already have categories, and Continue no longer requires picking one — a plain note explains
  no new categories will be added instead of a "select at least one" warning. First run is unchanged.
- **Screen readers now announce each step change** — focus moves to the new step's heading instead of
  staying wherever it was.
- **A failed "Finish setup" no longer leaves orphaned categories/accounts behind.** If a later step
  fails (e.g. the account create call), whatever categories/accounts this run already created get
  cleaned up automatically instead of sticking around unused.

## July 2026 (onboarding wizard fixes, category/account delete)

### Setup wizard

- **Re-entry no longer silently resets settings.** Re-opening the wizard from Settings used to seed
  the Money step from hardcoded defaults, quietly reverting currency, number format, and budget
  rollover day back to EUR/`de-DE`/day-13 (the wizard's own old hardcoded fallback — unrelated to
  the app's actual built-in default of day 1) even if you'd already changed them. It now seeds from
  your actual saved settings.
- **Adding a new debit account is opt-in on re-entry.** First run still always creates one debit
  account (you need at least one to use the app); re-opening the wizard later shows an "Add another
  debit account" checkbox instead of silently creating a duplicate.
- **Confirmation popup before "Finish setup"** lists what will be created (categories, accounts)
  and shows the currency, number format, and budget rollover day from the Money step — always shown
  even if unchanged, since only the fields that actually differ from your saved settings get
  written — before anything is applied. Includes a plain note that it doesn't check for duplicate
  categories, so re-running the wizard's Categories step will add to what you already have, not
  replace it.
- **Checking "Add a credit card" now requires a name to finish setup**, matching the debit account
  field — previously it silently skipped creating the card if the name was left blank.
- **Keyboard focus stays inside the confirmation popup** while it's open, instead of Tab being able
  to reach Back/Continue/Skip behind it.
- **New categories added on re-entry now sort after your existing ones** instead of restarting at
  the top of the list.

### Categories & accounts

- **Delete a category or account**, from its edit screen. An unused one deletes outright; one still
  referenced by transactions, installment plans, or (for accounts) card statements offers a
  reassign-then-delete flow: move everything to another existing category/account, or create a new
  one inline (e.g. to fix a typo without leaving the delete flow) — the move and the delete happen
  together, so nothing is left half-reassigned. You can't delete your only remaining category or
  account.
- **New/edited transactions can no longer pick an inactive (archived) category or account** — the
  "Active" toggle now actually behaves like an archive for new entries. Editing a transaction still
  always shows its own current category/account even if it's since been archived, so editing any
  other field on that transaction never forces a reassignment. Every other view (filters, analytics,
  budget totals, CSV export) is unaffected and keeps showing archived categories/accounts as before.
- **Reassign targets are active categories/accounts only**, for the same reason — you can still
  create a brand-new one inline instead.
- **Deleting your default account no longer leaves Settings pointing at a deleted one.** It now
  moves to whatever the account's data was reassigned to (or clears to "none" if the account had no
  data and was just deleted outright).
- **Deleting a category/account that turns out to still be in use** (e.g. another tab added a
  transaction to it moments earlier) now offers the reassign flow directly instead of showing an
  error and leaving you to retry the same delete.
- **Archived categories/accounts are labeled "(archived)"** wherever a transaction or installment
  plan's own current value keeps one selectable in a picker.

## July 2026 (installments, currency, onboarding)

### Installments

- **Installment plans**: log a purchase once as a bounded N-payment schedule (e.g. a phone financed over 24 months) instead of re-entering it every month. Create a plan inline from the transaction form, or manage existing plans from the Transactions tab.
- **Manage plans**: progress, edit, complete and delete for every plan, from a button on the Installments card in the Transactions tab.

### Currency and budget months

- **Settings → Money & months**: currency, number-format locale (comma vs dot decimals), and the day of the month the budget period rolls over are now per-tenant configuration instead of hardcoded EUR/`de-DE`/day-13 assumptions.
- The **setup wizard** collects these during first-run and can be re-opened any time from Settings to revisit them (also fixes categories/accounts started outside the wizard).

### Cash reconciliation

- **Reconciled badge** (✓) on a month's row once cash is entered and every card statement for that month is paid.

## July 2026 (reconciliation UX)

### Cash reconciliation

- **Gap split** on desktop and mobile: **Carryover**, **This month**, and **Total gap** columns replace a single opaque gap.
- Analytics copy explains how carryover vs this-month drift maps to reconciliation.

### Transactions

- **Statement payment rows** appear in the list when a deferred card statement is marked paid (derived from statement status + cash recon, not stored as transactions).
- **Header refresh** on every tab; pull-to-refresh on mobile. Toast on success or failure.

### Offline / PWA

- **IndexedDB snapshot** of the last successful load for read-only viewing when offline or when refresh fails.
- **Offline banner** distinguishes true offline vs online with stale cache; editing disabled until reconnect or refresh.

## July 2026

### Transactions

- **Date scope dropdown** replaces the old “filter by calendar date range” checkbox: budget month (default), last 3 months, all dates, or custom range anchored to the viewed month.
- **Per-day +** on date headers opens the add form with that calendar date pre-filled (FAB still adds for today).
- **Duplicate** — swipe left on a row (mobile) for **Copy**, or use **Duplicate** in the edit modal (desktop). Opens a new transaction with copied fields and a “Copied from …” hint. Swipe eases open/closed on release; tap an open row to close it.
- **Delete** (mobile swipe or batch select) uses an in-app confirm sheet with context.
- **Upcoming** recurring suggestions anchor monthly items to the viewed budget month (fixes missed suggestions when the prior charge landed in an earlier BM).
- **Upcoming** groups recurring patterns by category so subscription “Glovo” is not mixed with food orders sharing the same description.

### Dashboard

- **Recent activity** toggle: **Latest** (by transaction date) vs **Recently added** (by entry time).

### Analytics (mobile)

- YTD budget vs actual block and invested KPIs on the Summary segment.

### PWA / access

- Service worker no longer intercepts `/api` (fixes iOS auth failures).
- Access error screen shows copyable diagnostics; optional reload banner when a new build is available.

## June 2026 (Goals milestone)

- Goals tab: multi-scenario projections, FIRE/housing/rent-vs-buy charts, scenario show/hide, glossary.
