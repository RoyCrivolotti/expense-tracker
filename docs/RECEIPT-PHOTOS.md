# What a stored receipt photo holds

For contributors: what Keel takes out of a photo before storing it, where, and what it leaves.

A photo carries more than the picture: where and when it was taken, the phone, its owner, small copies of the original.
**No photo reaches the bucket without passing [`cleanPhoto`](../functions/_shared/photo/cleanPhoto.ts)**, called by
`storeReceipt`, the only code that writes a receipt. The small copy sent with it passes too.

It is done on the server because the server cannot trust what sends the photo: a page opened before a release, or a
request written by hand, sends what it likes. The browser shrinks a large photo before sending it, and drawing it again
drops these details, but a photo of 300 KB or less, one no wider or taller than 1,600 pixels, and one the browser cannot
draw are sent as they are. Doing it in the browser too would guarantee nothing more.

## The rule

The file is read as the list of parts it is, and only the parts the picture is drawn with are copied. A part nobody has
heard of is left out. The picture is never decoded, so no pixel changes and the cost is a pass over the bytes. What
follows the end of the picture (a second photo, the video of a live photo, the rest of a cropped screenshot) goes too.

Two things are read out and written anew, because the picture looks wrong without them:

- **The orientation.** A phone stores a photo as the sensor saw it, with a number from 2 to 8 that says how to turn it.
  The EXIF block that is stored holds that number and nothing else.
- **The colour profile.** Without it the colours of an iPhone photo turn dull. Only the curves and the primaries are
  kept ([`colorProfile.ts`](../functions/_shared/photo/colorProfile.ts)); names, dates and a display's serial number are
  not. A profile made of tables, as some scanners and printers write, is dropped, and the picture is shown as sRGB.

A photo that cannot be followed to the end of its list is refused with the message for an unsupported file. It is never
stored as it came. The limits on size and storage count what is stored as well as what was sent. A JPEG cut short inside its picture is the exception: it is cleaned, ended and stored.

| Sent | Stored |
| --- | --- |
| JPEG, PNG, WebP, also ones that move | Cleaned |
| HEIC and anything else | Refused. Safari can draw a HEIC, so a large one is shrunk there and arrives as a JPEG |
| PDF | As it came |

## What stays

- **A PDF keeps everything in it**: its author, its dates, the program that made it, and the details of any photo that
  was put in it without being drawn again.
- **The file's name**, in the database and not in the file. The app shows it.
- **Anything in the picture itself**, and bytes hidden on purpose in what it is drawn with: its compressed data, a
  JPEG's tables and its size and scan headers, a PNG's palette and transparency table.
- **Receipts stored before this rule**, which nothing rewrites. The ones that can hold details are the images whose row
  has no `width`: the browser sends a width only for a photo it has drawn again. Cleaning them later has a trap: a file is
  named by its bytes and the name is unique, so two receipts of one payment that clean to the same bytes clash.

A change to a cleaner is tested with the photos of `functions/_shared/testing/inventedPhotos.ts`, which hold invented
details in every place a format has for them. Never use a real photo.
