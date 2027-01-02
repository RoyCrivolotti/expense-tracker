# The Keel Capture shortcut

For whoever runs the app. You build one shortcut by hand, once, and share it with a link. Everybody who uses your app then
sets up their iPhone with two taps.

**Somebody else runs the app you use?** You need none of this. In the app, open Settings, Capture and follow the card.

## Before you start

- **Time:** allow an hour. Parts 1 to 6 are on the iPhone, Part 7 at a computer. You can stop after any step: Shortcuts
  saves as you go.
- **You need:** an iPhone with iOS 27 that is signed in to iCloud, your sign-ins for Cloudflare and GitHub, and a new note to
  keep an address and a link in. A later iOS may word things differently.
- **First:** the capture Worker is deployed and `CAPTURE_ENDPOINT` is set ([CAPTURE-WORKER.md](CAPTURE-WORKER.md)).
- **You cannot break anything by building it.** Nobody sees a change before Part 7. Do not tap a **play** button (a
  triangle): it would run the half-built shortcut. Without that, nothing is sent before Part 8.
- **A shortcut already sends your payments?** Leave it on. Part 8 says when to switch it off.

## How to read the steps

- **Add** an action means: tap the **Search** field at the bottom, type the name and tap it in the results. Its block lands
  at the bottom of the list. Leave it there, even if it looks out of place: Part 5 puts the blocks in order.
- **A pale word is an empty field, a blue word is a filled one.** Your phone may fill a field by itself. If it holds what
  the step asks for, leave it. If it holds another word, tap it, tap **Clear Variable**, and do the step.
- **The strip** is the row of names above the keyboard. Swipe it to the left to see the rest.
- **Close the keyboard** with the large **x** at the right end of the strip. Do it after typing, before the next step.
- **A block can look cut off** after you typed in it. Nothing is lost: step 24 shows it whole.
- **Something went wrong?** Tap the undo arrow at the bottom left until the list looks right, and repeat the step. If the
  arrow is grey, which it is after you reopen the shortcut, remove the wrong block with the small grey **x** on it and do
  the steps for that block again. Part 5 says how to move a block.

## Part 1. Copy the address

1. On your iPhone, open the app, then Settings, **Capture**. You should see a card called **Set up capture**. (If it is
    called **Bank payments, filled in for you**, the app has its shortcut already: go to "Changing it later".)
2. Tap **Show the steps** if that button is there.
3. Tap **Set it up by hand** if that button is there. A longer list appears. Do none of its steps, and make no key.
4. Scroll to the step **Enter the address** and tap **Copy**.
5. Paste it into your note. It looks like `https://capture.example.workers.dev/capture`.
6. Back in the app, tap **Back to the shared shortcut** if that button is there. The app remembers which list you chose.

**It worked if** your note holds an address that ends in `/capture`.

## Part 2. The start of the shortcut

7. Open **Shortcuts** and tap **+**. An empty list opens, with a **Search** field at the bottom. If you see a page that
    asks you to describe a shortcut, tap **Edit** at the top right first.
8. Tap the name at the top, tap **Rename**, type `Keel Capture` and tap the blue tick. The top must now say Keel
    Capture, with nothing before or after it: the app finds the shortcut by this name.
9. Under the **Search** field, tap **Automation**.
10. Scroll down to "Apps" and tap **Notification**. A block appears: "When I receive a notification from App". Leave its
    pale word **App** alone: each person chooses their own bank later.
11. Add **If**. Three blocks appear: If, Otherwise and End If.
12. In the If block, tap the pale word **Condition** and choose **Notification**.
13. Tap the blue word **Notification** you just put there. A sheet opens.
14. Under "Get", tap **App**. Close the sheet by swiping it down from its title.
15. Tap **has any value** and choose **does not have any value**. The block reads "If App does not have any value".
16. Add **If** again. Three more blocks land at the bottom.
17. If this new If already holds the blue words **If Result**, tap them, then tap **Clear Variable**.
18. In the same If, tap the pale word **Condition** and choose **Shortcut Input**. The block reads "If Shortcut Input has any
    value". A block called Receive appears at the very top. Leave it.
19. There are two blocks called **Otherwise**. Tap the grey **x** on the lower one.

**It worked if** the list reads: Receive, When I receive a notification, If App, Otherwise, End If, If Shortcut Input, End If.

## Part 3. What happens when someone connects

20. Add **Show Alert**.
21. Tap the text in the block, delete it, type the line below and close the keyboard. Return only starts a new line here.
    `Connect this phone to Keel? Tap OK only if you just tapped Connect in Keel.`
22. Add **Get Contents of URL**.
23. Tap the pale word **URL**, press and hold it, and tap **Paste**. Close the keyboard. The block may now look cut off.
24. Tap the back arrow at the top left, tap the **Keel Capture** tile, then **Edit** at the top right. Scroll to the bottom:
    the block shows the whole address from your note.
25. Tap the round arrow after the address. Rows called Method and Headers unfold. If they are hidden at the bottom, scroll.
26. Tap **GET** beside Method and choose **POST**.
27. Tap **Headers**, then **Add new header**.
28. Tap **Key** and type `Authorization`, with a z. It is shown cut short. Leave no second, empty row under
    Headers: the red minus beside a row removes it.
29. Tap **Text**, type `Bearer` and one space, then tap **Shortcut Input**, near the end of the strip.
30. Check that Request Body says **JSON**. Under it, tap **Add new field** and choose **Boolean**.
31. Tap **False** and choose **True**. Tap **Key** and type `hello`. Close the keyboard. The row must read hello and True.
32. Tap the round arrow to fold the block.
33. Add **Get Dictionary Value**. The block reads "Get Value for Key in Dictionary".
34. Tap the pale word **Key** and type `ok`. Close the keyboard.
35. Tap the pale word **Dictionary** and choose **Contents of URL**.
36. Add **If**. Tap its pale word **Condition** and choose **Dictionary Value**.
37. Tap the grey **x** on the lowest **Otherwise**.
38. Add **Store Content**. The block reads "Store Content as Name".
39. Tap the pale word **Content** and, in the strip, **Shortcut Input**.
40. Tap the pale word **Name** and type `keel-key`. Close the keyboard. The block reads "Store Shortcut Input as keel-key".

## Part 4. What happens when a payment arrives

41. Add **Get Stored Content**.
42. Tap the pale words **Stored Content** and, in the strip, **keel-key**.
43. Add **Set Variable**.
44. Tap the pale word **Variable Name** and type `Bank`. Close the keyboard.
45. Tap the pale word **Input** and choose **Notification**.
46. Tap the blue word **Notification**, tap **App** under "Get", and close the sheet. The block reads "Set variable Bank to
    App".
47. Copy the address from your note again. Then do steps 22 to 26 once more, for a second **Get Contents of
    URL** at the bottom.
48. Tap **Headers**, then **Add new header**. Tap **Key** and type `Authorization`.
49. Tap **Text**, type `Bearer` and one space, then tap **keel-key** in the strip. Here it is keel-key, not Shortcut Input.
50. Add six fields under Request Body, one for each line of this table:

    | Key | Name in the strip | Under "Get" |
    | --- | --- | --- |
    | `app` | **Notification** | **App** |
    | `bundle` | **Bank** | **Bundle Identifier** |
    | `title` | **Notification** | **Title** |
    | `subtitle` | **Notification** | **Subtitle** |
    | `body` | **Notification** | **Body** |
    | `date` | **Notification** | **Date** |

    1. Tap **Add new field** and choose **Text**.
    2. Tap **Key** and type the first word of the line.
    3. Tap **Text**, then the name in the strip. **Notification** is the very last one. **Bank** is in the middle: swipe
       slowly.
    4. Close the keyboard. Tap the blue word you just put there, and a sheet opens.
    5. Under "Get", tap the last word of the line. If you do not see it, swipe the sheet up. Close the sheet, but
       leave the one for `date` open.
51. In the sheet for `date`, swipe up, tap the word beside **Date Format** and choose **ISO 8601**.
52. Switch on **ISO 8601 Time** below it. The example must show a time, such as `2027-09-15T09:41:00+02:00`. Close the
    sheet.
53. Read the six lines: app App, bundle Bundle Identifier, title Title, subtitle Subtitle, body Body, date Date.
54. Tap the round arrow to fold the block.

## Part 5. Put the blocks in order

To move a block, press and hold an **empty part** of it until it lifts, then drag. Its icon opens a menu instead: tap beside
the menu to close it. To go further than the screen, hold the block at the very bottom edge until the list moves. A block
that lands one place off can be dragged again.

55. Drag **Store** up until it sits right under "If Dictionary Value". It moves in a little: it is inside that If.
56. There are three **End If** blocks. Drag the top one to the very bottom of the list.
57. Drag the End If that now comes first, right under "If Shortcut Input", down until it sits right under the next one.
    The two are now one below the other.
58. Drag **Otherwise** down until it sits right under both. Then add **Nothing**. It stays last.
59. Compare the whole list with this one, top to bottom:

    ```text
    Receive … from Nowhere. If there's no input: Continue
    When I receive a notification from App            (App pale)
    If [Notification's App] does not have any value
        If [Shortcut Input] has any value
            Show alert  Connect this phone to Keel? …
            Get contents of  https://…/capture        (hello)
            Get Value for ok in [Contents of URL]
            If [Dictionary Value] has any value
                Store [Shortcut Input] as keel-key
            End If
        End If
    Otherwise
        Get keel-key
        Set variable Bank to [Notification's App]
        Get contents of  https://…/capture            (app, bundle, title, subtitle, body, date)
    End If
    Nothing
    ```

60. Look twice at two things. **Get keel-key** comes right after Otherwise. Both addresses are the text you pasted, not a
    blue word.
61. Tap the back arrow at the top left. The shortcut is saved.

## Part 6. Write the questions and make the link

Each new person is asked these two questions. Choose no app in this copy and do not connect it: it is only there to share.

62. Press and hold the **Keel Capture** tile and tap **Details**, then **Import Questions**.
63. Tap **Add New Question…**. Under "Notification", tap **App**.
64. Tap the question field and type `Choose your bank's app. You can add more later.` Tap the back arrow.
65. Tap **Add New Question…** again. Under "Notification", tap **Automation**.
66. Type `Turn on Automation so Keel fills in your payments.` Leave the switch below it **off**: if it is on here, it
    only looks on for the new person, and no payment ever arrives. Tap the back arrow.
67. Both questions are listed. Tap the back arrow, then the blue tick.
68. Press and hold the tile, tap **Share**, then **Copy iCloud Link**.
69. Paste the link into your note. It looks like `https://www.icloud.com/shortcuts/` and a row of letters and digits.
70. Press and hold the tile, tap **Rename** and type `Keel Capture original`. The copy you add in Part 8 needs the old name,
    and the link keeps it.

**It worked if** your note holds the link and the tile says Keel Capture original.

## Part 7. Give the link to the app

Do this on a computer. You add one setting. To take it back later, delete it and deploy again.

71. On the iPhone, email yourself the link from your note. Open that email on the computer and copy the link.
72. Sign in at `dash.cloudflare.com` and open **Workers & Pages**. The app and the capture Worker are
    separate entries in that list. Open **the one that serves the app**. On the capture Worker this setting does nothing.
73. Open **Settings**, then **Variables and Secrets**. If `CAPTURE_ENDPOINT` is not there, go back: it is the wrong entry.
74. Choose **Production** and tap **Add**. The name is `CAPTURE_CONNECT_SHORTCUT_URL`, the value is the link you copied.
    Leave the type as **Text** and tap **Save**.
75. Choose **Preview** and add the same.
76. Go back to the list. If one more entry has `CAPTURE_ENDPOINT` in the same place, it is a test copy of the app:
    do the last two steps there too. If none has, go on.
77. The app reads the setting only when it is deployed. On `github.com`, open the repository your app is deployed from
    (your copy of this one). Tap **Actions**, **Deploy**, **Run workflow**, then the green **Run workflow**.
78. A new line appears at the top of the list. Wait for its green tick, 10 to 25 minutes, now and then 45. Until
    then it has a yellow dot and the card in the app stays as it was. That is normal.
    - **It says Waiting:** open the line, tap **Review deployments**, tick the box, then **Approve and deploy**.
    - **It has a red cross:** it failed. Open the line and tap **Re-run jobs**, then **Re-run failed jobs**. If it fails
      again, look in [DEPLOYMENT.md](DEPLOYMENT.md).

## Part 8. Try it as a new person would

On your iPhone, open the app in Safari or from the Home Screen, not the iPhone app. Reload it and go to Settings, Capture.
The card is now called **Bank payments, filled in for you**, and its first step is **Add the Keel shortcut**.
If it is still called **Set up capture** after the green tick, tap **Show the steps**, then **Back to the shared
shortcut**. If that button is not there, the app does not have the setting: check steps 72 to 78.

79. **Only if another shortcut on this iPhone already sends payments:** switch it off, or each payment arrives twice.
    In Shortcuts, tap the back arrow until you see **Library**, then tap **Automation**. Each line names a bank, with its
    shortcut below. Switch off the lines of the banks you are about to add. The line under "Finish Setting Up" is Keel
    Capture original: leave that one alone.
80. On the card, tap **Add to Shortcuts**, then **Set Up Shortcut**. If Shortcuts says it can't be opened, wait a minute and
    try once more: a new link can fail the first time.
81. Do what the two screens say: choose your bank's app, then turn on **Automation**. Tap the blue button under each.
82. Back in the app, tap **Connect this iPhone**. Shortcuts opens and asks "Connect this phone to Keel?". Tap **OK**.
83. After a few seconds iOS asks whether Keel Capture may connect to your address. Tap **Allow**.
84. Go back to the app. It says **Connected, waiting for the first payment**.
85. Pay for something small. The payment appears in To review.
86. For a second bank, do step 79 for it first. Then tap **Add a bank** on the card, **Edit**, and the **+** beside your
    first bank's app.

**If it does not work:**

- **Add Shortcut does nothing** (a fault of Apple's): tap **Skip Setup**. Open the shortcut, tap **Edit**, tap the pale word
  **App** and choose your bank's app. Tap the round arrow beside it and switch **Automation** on.
- **Payments arrive twice:** look at the **Automation** page again (step 79). Only one line that is on may be for that
  bank. Keel Capture's own line says "any of 2 apps" once it has two: tap it, then **Edit**, to see which.
- **Connected never appears**, or you tapped **Don't Allow**: tap **Connect again** in the app, then **OK** and **Allow**.
- **Nothing arrives while the phone is locked:** press and hold the tile, tap **Details**, **Privacy**, and switch on **Allow
  Running When Locked**.

## Changing it later

The link is a picture of the shortcut as it was, so a change reaches new people only through a new link. Do all of this on
the phone that has **Keel Capture original**:

1. If you added your own copy, rename it first: press and hold **Keel Capture**, tap **Rename** and type `Keel Capture mine`.
   Shortcuts refuses a name that is in use without saying so, and keeps the old one.
2. Make the change in **Keel Capture original**. To change one of the two questions, press and hold the tile, tap **Details**,
   **Import Questions**, then the question. Delete the old words, type the ones in step 64 or 66, tap the back arrow twice
   and then the blue tick.
3. Rename **Keel Capture original** to `Keel Capture`. Look at the tile: it has to say exactly that before you go on.
4. Press and hold it, tap **Share**, then **Copy iCloud Link**. This is a new link. The old one still gives the old shortcut.
   Paste both into a note, so you can tell them apart.
5. Rename it back to `Keel Capture original`, and then your own copy back to `Keel Capture`. If payments stop after that, tap
   **Connect again** in the app.
6. In Cloudflare, go to the same place as in step 72 and replace the value of `CAPTURE_CONNECT_SHORTCUT_URL` with the
   new link, under **Production**, under **Preview**, and in the test copy if there is one (step 76). Then deploy the
   app again and wait for the green tick (steps 77 and 78).
7. In the app, reload Settings, Capture and open **Add to Shortcuts** (or **Add it again**). It should show the changed
   shortcut. Close it without adding it.
8. Only now stop the old link. Open **the old link itself** in Safari on the phone and let it open in Shortcuts, then tap the
   button at the top right and **Stop Sharing**. Check that the new link still opens.

People who have a copy keep the one they have until they add it again. This is the order, for your own copy too:

1. In Shortcuts, press and hold **Keel Capture** and tap **Delete**, then **Delete Shortcut**.
2. In the app, tap **Add it again** and choose every bank again.
3. Tap **Connect again**: a new copy is not connected yet.

If Shortcuts says "You already have a shortcut named Keel Capture", tap **Cancel** and start at 1. **Replace** and **Keep
Both** each left two copies on iOS 27.0, and then every payment arrives twice.

## What Connect does

For whoever changes the code. With `CAPTURE_CONNECT_SHORTCUT_URL` set, Settings, Capture shows two taps in place of the steps
in [CAPTURE.md](CAPTURE.md), "Setting up a phone" ([`useConnectPhone.ts`](../src/ui/settings/useConnectPhone.ts)). Without
it, and always in the iPhone app, which opens no `shortcuts:` address, the card is the one described there.

- **Add to Shortcuts** is a plain link to the iCloud page.
- **Connect this iPhone** makes a key named after the device and the day, then opens
  `shortcuts://run-shortcut?name=Keel%20Capture&input=text&text=<key>`. The shortcut asks the person to confirm, says hello
  to the Worker with the key ([CAPTURE-WORKER.md](CAPTURE-WORKER.md)) and keeps it only if the Worker accepts it.
- **The check** reads the keys every three seconds for two minutes, and whenever the page comes back into view. A key that
  has been used means the phone answered: "Connected, waiting for the first payment".

**The key is never shown, kept or logged by the page.** It is in the answer that made it and in the address that hands it
over, which iOS gives to Shortcuts and no browser keeps in its history. The browser remembers only the public ids of what
it handed over, which is how it knows "This iPhone" in the list. Leaving the screen while the key is being made revokes it
and opens nothing.

**Connect again** makes a new key. The one it replaces works until a notification has come in with the new one, and is then
revoked when this card is next open, so pressing Cancel or losing the connection costs no payment. A hello is not enough:
if its answer is lost, the phone keeps the old key. The card tells the two apart because a key says hello once, so any
later use is a notification. Only keys this browser handed over are ever revoked that way, and disconnecting "This iPhone"
revokes all of them. With three keys in use, one it handed over that no phone ever used makes room; otherwise the card asks
for one to be disconnected.

**A renamed shortcut is not found**, because the link knows it by name alone. Shortcuts says so and the page cannot hear
it: the key is simply never used. The waiting state therefore names the shortcut and offers Connect again.

**Why the shortcut is built this way.** A shortcut run by a link has no notification, which is how the first If tells
connecting from a payment. The Worker answers `ok` only to a key it accepts, so a refused key is never stored. It does not read
`subtitle` yet: the field is sent so that shared copies need no change when it does. **Nothing** comes last so that iOS asks
nothing at the end of a run. The link holds the Worker's address, which is not a secret, and no key.
