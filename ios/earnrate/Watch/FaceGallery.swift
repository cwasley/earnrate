#if DEBUG
import SwiftUI

// The complications as the face draws them in full color, from a fixture
// face, for screenshots: `-EarnrateWatchFace <screen>`.
struct FaceGallery: View {
    let face: WatchFace

    var body: some View {
        ScrollView {
            VStack(spacing: 10) {
                HStack(spacing: 10) {
                    EverydaySymbol(row: "category:grocery.supermarket", label: "Groceries")
                    BonusRing(bonus: face.bonus)
                    BonusRing(bonus: nil)
                }
                .frame(height: 50)
                rectangle("category:grocery.supermarket")
                // A narrow face: the rate is cut before the condition count.
                HStack(spacing: 10) {
                    rectangle("merchant:costco")
                        .frame(width: 130)
                    EverydaySymbol(row: "merchant:costco", label: "Costco")
                        .frame(height: 50)
                }
                HStack(spacing: 10) {
                    BonusRing(bonus: face.bonus.map {
                        WatchFace.Bonus(name: $0.name, figure: "$200", of: "spent", fraction: nil, days: nil, color: $0.color)
                    })
                    BonusRing(bonus: face.bonus.map {
                        WatchFace.Bonus(name: $0.name, figure: "Spend met", of: nil, fraction: 1, days: nil, color: $0.color)
                    })
                    EverydaySymbol(row: "category:dining", label: "Dining")
                }
                .frame(height: 50)
                ForEach(["category:other", "category:dining"], id: \.self) { row in
                    rectangle(row)
                }
            }
            .frame(maxWidth: .infinity)
        }
    }

    private func rectangle(_ row: String) -> some View {
        EverydayRectangle(face: face, row: row, label: "Dining")
            .frame(height: 50)
            .padding(8)
            .background(.white.opacity(0.08), in: .rect(cornerRadius: 10))
    }
}

// The Smart Stack cards the face asks to be suggested now, as the stack
// draws them, for screenshots: `-EarnrateWatchStack <screen>`. Here's card
// alone while it's fresh, otherwise each kind of place's; then a card whose
// pick has gone.
struct StackGallery: View {
    let face: WatchFace

    var body: some View {
        let now = Date.now
        let stack = face.stack(at: now)
        let ids = (stack.here == nil ? [] : [WatchFace.Place.hereId]) + stack.kinds.map(\.id)
        ScrollView {
            VStack(spacing: 10) {
                ForEach(ids + ["kind:gone"], id: \.self) { id in
                    StackCard(face: face, place: face.place(id, at: now))
                        .frame(height: 50)
                        .padding(8)
                        .background(.white.opacity(0.08), in: .rect(cornerRadius: 10))
                }
            }
            .frame(maxWidth: .infinity)
        }
    }
}
#endif
