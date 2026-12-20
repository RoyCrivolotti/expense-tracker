// Not built yet: notifications and the number on the icon, and the ops that let the page reach the purchase, which is
// `Purchases` in Store/. Signing in is built (`SignIn`), and the system's sheet is behind a seam of its own, `SignInSeam`.
//
// Any of them that takes messages from the page adds an op to `Channel` rather than a handler of its own. Its handler
// lives in the page's world, where every frame can see it, since WebKit cannot add a handler to one frame only, so it
// answers only what `Routing.acceptsMessage` accepts, Keel's own address in the main frame. Treat everything served on
// Keel's origin as trusted by that rule: a frame of Keel's origin can post through its parent's handler and pass as the
// main frame. An op that injected script must not drive needs its own guard (a recent touch, as `Printing` has, or a
// system sheet the person confirms). An op logs no address, which can carry a code in its query.
