# The Keel Capture shortcut

For whoever runs the app. You build one shortcut by hand, once, and share it with a link. Everybody who uses your app
adds their copy from that link and connects it with a button. The first section says what that button does; the rest is
how to build the shortcut, tap by tap.

## What Connect does

With `CAPTURE_CONNECT_SHORTCUT_URL` set, Settings, Capture shows two taps in place of the steps in
[CAPTURE.md](CAPTURE.md), "Setting up a phone" ([`useConnectPhone.ts`](../src/ui/settings/useConnectPhone.ts)). Without
it the card is the one described there, `CAPTURE_SHORTCUT_URL` included. The iPhone app always shows those steps, since it
opens no `shortcuts:` address: 7 with `CAPTURE_SHORTCUT_URL` set, 16 without.

- **Add to Shortcuts** is a plain link to the iCloud page. Shortcuts asks for the bank's app and for Automation to be turned on.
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

## Before you build it

Each installation needs its own, because the address of its capture Worker is inside. It holds no key, so the link can go
to anyone you let in. Whoever has the link can read the address, which is not a secret: the Worker refuses a request
without a key.

- **Time:** about 30 minutes, on an iPhone with iOS 27 that is signed in to iCloud.
- **Before you start:** the capture Worker that understands a hello is deployed ([CAPTURE-WORKER.md](CAPTURE-WORKER.md)).
- **Tried:** parts 1 to 4 in the iOS 27.0 simulator, and the finished shortcut there against a local Worker: connecting,
  a key the Worker refuses, no connection, pressing Cancel, and a notification. Part 5 and a notification while locked
  were tried there with the same blocks in an earlier order. Sharing by link, both questions and reading the kept key
  while locked were tried on a real iPhone with a smaller test shortcut. A word on your phone may differ.

## How to read the steps

- **A pale word is an empty field, a blue word is a filled one.** A step that says "tap the pale word X" expects it empty.
  A real phone sometimes fills it in by itself. If yours is already blue, tap it, tap **Clear Variable**, and it turns pale.
- **The strip** is the row of blue names that appears at the bottom when you tap a field. Swipe it to the left to see the
  rest. Close it with the **x** at its right end.
- **A new action lands at the bottom of the list.** To find one, tap the **Search** field at the bottom, type its name and
  tap the result.
- **If a screen does not match its step, stop there.** Nothing is sent anywhere until the shortcut is run.

## Part 1. The trigger and the two questions it asks itself

1. In the app, open Settings, Capture. On a phone, tap **Set it up by hand** if you see it. Tap **Copy** beside the address
   that ends in `/capture`. It looks like `https://capture.example.workers.dev/capture`.
   Then tap **Back to the shared shortcut**, if you came by that button: the app remembers which way you chose.
2. Open **Shortcuts** and go to **All Shortcuts**.
3. Tap **+**.
4. If a page about describing a shortcut opens, tap **Edit** at the top right.
5. Tap the shortcut's name at the top, tap **Rename**, type `Keel Capture` and tap done. The name has to be exactly that:
   the app finds the shortcut by it.
6. Tap the **Search** field at the bottom, then the word **Automation** under it.
7. Scroll down and tap **Notification**. A block appears: "When I receive a notification from App".
8. Leave the pale word **App** as it is. The block says 'Configure "App" to enable this automation', which is right: each
   person chooses their own bank's app.
9. Search for `If` and tap **If**. Three blocks appear: If, Otherwise and End If.
10. In the If block, tap the pale word **Condition**.
11. In the list, tap **Notification**.
12. Tap the blue word **Notification** you just put there. A sheet opens.
13. Under "Get", tap **App**. Close the sheet by swiping it down from its title.
14. Tap **has any value** and choose **does not have any value**. The block reads "If App does not have any value". A
    shortcut run by a link has no notification, so this is how it knows the two apart.
15. Search for `If` and tap **If** again. Three more blocks land at the bottom.
16. In this second If, tap the blue word **If Result**, then **Clear Variable**. (Skip this if the word is already pale.)
17. Tap the pale word **Condition**, swipe the strip to the left and tap **Shortcut Input**. Leave **has any value**. A
    block called Receive appears at the very top. Leave it.
18. Tap the grey **x** on the second **Otherwise**, the lower one. Keep the first.

## Part 2. What happens when the person connects

19. Search for `Show Alert` and tap it.
20. Tap the text in the block, select all of it and type:
    `Connect this phone to Keel? Tap OK only if you just tapped Connect in Keel.`
21. Search for `Get Contents of URL` and tap it.
22. Tap the pale word **URL** and paste the address **at once**. If the field is left empty it can fill itself with a blue
    name. If you see that, tap it, tap **Clear Variable** and paste again.
23. Tap the round arrow at the end of the address. If you cannot see it, tap the back arrow at the top left, press and hold
    the shortcut, tap **Edit**, then **Editor** at the top right. The arrow is there now.
24. Tap **GET** beside Method and choose **POST**.
25. Tap **Headers**, then **Add new header**.
26. Tap **Key** and type `Authorization`.
27. Tap **Text**, type `Bearer` and one space, then tap **Shortcut Input** in the strip. Leave no empty row under Headers.
28. Check that Request Body says **JSON**.
29. Tap **Add new field** and choose **Boolean**.
30. Tap **Key** and type `hello`.
31. Tap **False** and choose **True**. Close the strip and look again: it must say True.
32. Tap the round arrow to fold the block.
33. Search for `Get Dictionary Value` and tap it. The block reads "Get Value for Key in Dictionary".
34. Tap the pale word **Key** and type `ok`.
35. Tap the pale word **Dictionary**. In the list, tap **Contents of URL**.
36. Search for `If` and tap it. In the new block, tap the pale word **Condition** and, in the list, **Dictionary Value**.
    Leave **has any value**. The Worker answers `ok` only to a key it accepts.
37. Tap the grey **x** on the lowest **Otherwise**.
38. Search for `Store Content` and tap it. The block reads "Store Content as Name".
39. Tap the pale word **Content**, swipe the strip to the left and tap **Shortcut Input**.
40. Tap the pale word **Name**, type `keel-key` and tap return.

## Part 3. What happens when a payment arrives

41. Search for `Get Stored Content` and tap it.
42. Tap the pale words **Stored Content** and tap **keel-key** in the strip.
43. Search for `Set Variable` and tap it.
44. Tap the pale word **Variable Name** and type `Bank`.
45. Tap the pale value and, in the list, **Notification**. (If a blue word is there, clear it first.)
46. Tap the blue word **Notification**, tap **App** under "Get", and close the sheet.
47. Search for `Get Contents of URL` and tap it.
48. Tap the pale word **URL** and paste the same address at once, as in step 22.
49. Tap the round arrow, as in step 23.
50. Tap **GET** and choose **POST**.
51. Tap **Headers**, then **Add new header**. Key: `Authorization`. Text: `Bearer` and one space, then **keel-key** from the
    strip. Here it is keel-key, not Shortcut Input.
52. Under Request Body, add six fields. For each one tap **Add new field**, choose **Text**, tap **Key** and type the name
    from the table. Then tap the pale word **Text**, swipe the strip to the left, tap the variable, and do what the last
    column says. Close each sheet by swiping it down from its title.

    | Key | Variable | Then |
    | --- | --- | --- |
    | `app` | **Notification** | Tap the blue word, tap **App** |
    | `bundle` | **Bank** | In the sheet that opens, under "Get", tap **Bundle Identifier** |
    | `title` | **Notification** | Tap the blue word, tap **Title** |
    | `subtitle` | **Notification** | Tap the blue word, tap **Subtitle** |
    | `body` | **Notification** | Tap the blue word, tap **Body** |
    | `date` | **Notification** | Tap the blue word, tap **Date**, then do step 53 in the same sheet |

    The Worker does not read `subtitle` yet. It is sent so that shared copies need no change when it does.

53. Swipe the sheet up. Tap **Date Format** and choose **ISO 8601**. Switch on **ISO 8601 Time** below it. The example must
    show a time, such as `2027-09-15T09:41:00+02:00`, and not only a day.
54. Tap the round arrow to fold the block.

## Part 4. Put the blocks in order

To move a block, press and hold it for about a second until it lifts, then drag. To go further than the screen, hold it at
the very bottom edge until the list moves. Let the list come to rest before you lift the next one.

55. Drag **Store** up until it sits right under "If Dictionary Value". It moves in a little: it is inside that If.
56. There are three **End If** blocks. Drag the top one to the very bottom of the list.
57. Drag the End If that now comes first, right under "If Shortcut Input", down until it sits right under the next one.
    The two are now one below the other.
58. Drag **Otherwise** until it sits right under both.
59. Search for `Nothing` and tap it. It lands last, so that iOS asks nothing at the end of a run.
60. Compare the whole list with this one, top to bottom:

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

61. Check both addresses once more. Each is the text you pasted, never a blue word.
62. Tap the back arrow at the top left. The shortcut is saved.

## Part 5. The two questions a new person is asked

63. Press and hold the **Keel Capture** tile and tap **Details**.
64. Tap **Import Questions**, then **Add New Question…**.
65. Under "Notification", tap **App**.
66. Tap the question field and type `Choose your bank's app. You can add more later.`
67. Tap the back arrow at the top left, then **Add New Question…** again.
68. Under "Notification", tap **Automation**.
69. Type `Turn on Automation so Keel fills in your payments.` Leave the switch under "Default Answer" **off**. With it on, the
    new person sees Automation already on, yet it is off once they tap Done, and no payment ever arrives. Only a switch they
    turn on themselves stays on (seen in the iOS 27.0 simulator with "Customise Shortcut…", not with a shared link).
70. Tap the back arrow. Both questions are listed. Do not tap "Customise Shortcut…": that answers them for your own copy.
71. Tap the back arrow, then **Done**.

## Part 6. Share it

Never connect this first copy or choose an app in it. It is only there to be shared, and a copy that never had a key cannot
pass one on.

72. Press and hold the tile, tap **Share**, then **Copy iCloud Link**.
73. Paste the link into a note. It looks like `https://www.icloud.com/shortcuts/` and a row of letters and digits.
74. Press and hold the tile, tap **Rename** and type `Keel Capture original`. Your own phone can then add a copy that is
    called Keel Capture, and the app will not find two. The link keeps the old name.
75. Give the link to the app. In the Cloudflare dashboard, **Workers & Pages** lists the app and the capture Worker side by
    side. Open **the project that serves the app**, not the Worker that receives the payments: on the Worker this
    variable does nothing.
    1. Open **Settings**, then **Variables and Secrets**. `CAPTURE_ENDPOINT` is in the list. If it is not, you are in the
       wrong project.
    2. Choose **Production** and tap **Add**.
    3. Leave the type as **Text**. The name is `CAPTURE_CONNECT_SHORTCUT_URL` and the value is the link. Tap **Save**.
    4. Choose **Preview** and add the same.
    5. If staging is a project of its own, do the same there.

    It worked if `CAPTURE_CONNECT_SHORTCUT_URL` is now listed beside `CAPTURE_ENDPOINT`, under Production and under Preview.
76. Deploy the app again: a variable reaches it with its next deployment.

## Part 7. Try it as a new person would

First check that the setting has arrived. On your iPhone, open the app in Safari or from the Home Screen, not the iPhone
app. Reload it and go to Settings, Capture. The card there is now called **Bank payments, filled in for you**, and its steps
begin with **Add the Keel shortcut**. If they are folded away, tap **Show the steps**.

If the card is still called **Set up capture**:

- You may have tapped **Set it up by hand** in step 1, which this browser remembers. Tap **Show the steps** if they are
  folded away, then **Back to the shared shortcut** if it is there.
- If the name stays, stop here. Either the variable is not on the project that serves the app (step 75), or the app has not
  been deployed since (step 76).

77. On that card, tap **Add to Shortcuts**. If Shortcuts says it can't be opened, wait a minute and try once more: a link
    made seconds ago can fail the first time. If **Add Shortcut** does nothing, a fault of Apple's, tap **Skip Setup**, then
    choose the app and switch **Automation** on inside the shortcut.
78. Do what the two screens say: choose your bank's app, then turn on **Automation**.
79. Back in the app, tap **Connect this iPhone**. Shortcuts opens and asks "Connect this phone to Keel?". Tap **OK**.
80. The first time, iOS asks whether Keel Capture may connect to your Worker's address. Tap **Allow**.
81. Go back to the app. Within a few seconds it says **Connected, waiting for the first payment**.
82. Pay for something small. The payment appears in To review. If none arrives while the phone is locked, check **Allow
    Running When Locked**: press and hold the tile, **Details**, **Privacy**. It was on by itself in the simulator.

If a bank already sends payments through another shortcut on the same phone, each payment arrives twice until one of the two
is off.

## Changing it later

The link is a picture of the shortcut as it was, so a change reaches new people only through a new link. Do all of this on
the phone that has **Keel Capture original**:

1. If you added your own copy, rename it first: press and hold **Keel Capture**, tap **Rename** and type `Keel Capture mine`.
   Two shortcuts cannot share a name. Shortcuts refuses the second one without saying so and keeps the old name.
2. Make the change in **Keel Capture original**. To change one of the two questions, press and hold the tile, tap **Details**,
   **Import Questions**, then the question. Delete the old words, type the ones in step 66 or 69, tap the back arrow twice and
   then **Done**.
3. Rename **Keel Capture original** to `Keel Capture`. Look at the tile: it has to say exactly that before you go on.
4. Press and hold it, tap **Share**, then **Copy iCloud Link**. This is a new link. The old one still gives the old shortcut.
   Paste both into a note, so you can tell them apart.
5. Rename it back to `Keel Capture original`, and then your own copy back to `Keel Capture`. If payments stop after that, tap
   **Connect again** in the app.
6. In Cloudflare, open the same place as in step 75 and replace the value of `CAPTURE_CONNECT_SHORTCUT_URL` with the new link,
   under **Production** and under **Preview**. Then deploy the app again (step 76).
7. In the app, reload Settings, Capture and open **Add to Shortcuts** (or **Add it again**). It should show the changed
   shortcut. Close it without adding it if you want to keep your own copy.
8. Only now stop the old link. Open **the old link itself** in Safari on the phone and let it open in Shortcuts, then tap the
   button at the top right and **Stop Sharing**. Check that the new link still opens.

People who have a copy keep the one they have until they add it again. A copy added again has no key, so they tap **Connect
again** after it.
