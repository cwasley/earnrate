import SwiftUI

// Every saved deal, filtered and searched by the engine
// (`AppModel.dealsList`).
struct DealsView: View {
    let filter: DealsFilter
    let query: String

    var body: some View {
        EmptyView()
    }
}

// My wallet's rows under the stack.
struct DealsBlockView: View {
    let block: AppModel.DealsBlock

    var body: some View {
        EmptyView()
    }
}
