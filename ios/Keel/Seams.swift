// Not built yet: notifications and the number on the icon. Signing in (`SignIn`) and the purchase (`StoreOps`) are, each
// behind a seam of its own (`SignInSeam`, `StoreSeam`).
//
// Anything that takes messages from the page adds an op to `Channel` rather than a handler of its own. Its handler
// lives in the page's world, where every frame can see it, since WebKit cannot add a handler to one frame only, so it
// answers only what `Routing.acceptsMessage` accepts, Keel's own address in the main frame. Treat everything served on
// Keel's origin as trusted by that rule: a frame of Keel's origin can post through its parent's handler and pass as the
// main frame. An op that injected script must not drive needs its own guard (a recent touch or click, as `Printing` and
// `StoreOps` have, or a system sheet the person confirms). An op logs no address, which can carry a code in its query.
