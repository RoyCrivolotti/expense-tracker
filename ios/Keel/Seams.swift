// Not built yet: signing in, notifications and the number on the icon, and the purchase.
//
// Any of them that takes messages from the page adds a handler to the web view's `userContentController` in the page's
// own world, where every frame can see it, since WebKit cannot add a handler to one frame only. So every such handler
// answers only what `Routing.acceptsMessage` accepts, Keel's own address in the main frame, as the print handler
// (`Printing`) does, and logs no address, which can carry a code in its query.
