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
                ForEach(["category:grocery.supermarket", "category:other", "category:dining"], id: \.self) { row in
                    EverydayRectangle(face: face, row: row, label: "Dining")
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
