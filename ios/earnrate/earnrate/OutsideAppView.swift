import SwiftUI
import WidgetKit

// Settings → Widgets, Control Center and Siri: the widgets drawn by their
// own views from the files they read, the Card for Here control, and a few
// of the Siri phrases, each with one line on adding it. It reads only what
// the widgets read and asks for nothing.
struct OutsideAppView: View {
    let text: OutsideText

    private var sheet: WidgetSnapshot? { SharedSheet.read() }
    private var bonuses: BonusSnapshot? { SharedBonuses.read() }

    var body: some View {
        let snapshot = sheet
        let bonuses = bonuses
        let today = Day.text(.now)
        let tracked = bonuses?.bonuses(on: today) ?? []
        List {
            Section {
                VStack(spacing: 14) {
                    WidgetTile(ratio: 364 / 170) {
                        CheatSheetView(sheet: snapshot?.sheet(on: today), empty: snapshot?.empty, family: .systemMedium)
                    }
                    HStack(alignment: .top, spacing: 14) {
                        Preview(name: text.widgets.bonus) {
                            WidgetTile(ratio: 1) {
                                BonusWidgetView(title: bonuses?.title ?? text.widgets.bonus, bonuses: tracked.isEmpty ? [.sample] : tracked, empty: bonuses?.empty, family: .systemSmall)
                                    .redacted(reason: tracked.isEmpty ? .placeholder : [])
                            }
                        }
                        Preview(name: text.widgets.purchase) {
                            LockTile(label: text.widgets.lock) {
                                PurchaseView(row: snapshot?.sheet(on: today)?.rows.first, empty: snapshot?.empty, family: .accessoryRectangular)
                            }
                        }
                    }
                }
                .padding(.vertical, 4)
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0))
                .allowsHitTesting(false)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel([text.widgets.sheet, text.widgets.bonus, text.widgets.purchase].joined(separator: ", "))
            } header: {
                SectionTitle(text.widgets.title)
            } footer: {
                Text(text.widgets.how).foregroundStyle(Color.inkSecondary)
            }

            Section {
                HStack(spacing: 14) {
                    Image(systemName: "location.fill")
                        .font(.title3)
                        .foregroundStyle(.white)
                        .frame(width: 56, height: 56)
                        .background(Color(hex: "#2c2a3a"), in: Circle())
                        .accessibilityHidden(true)
                    Text(text.control.name)
                        .font(.headline)
                }
                .padding(.vertical, 4)
            } header: {
                SectionTitle(text.control.title)
            } footer: {
                Text(text.control.how).foregroundStyle(Color.inkSecondary)
            }
            .surfaceRows()

            Section {
                ForEach(text.siri.phrases, id: \.self) { phrase in
                    Text("“\(phrase)”")
                }
            } header: {
                SectionTitle(text.siri.title)
            } footer: {
                Text(text.siri.how).foregroundStyle(Color.inkSecondary)
                    .endsList()
            }
            .surfaceRows()
        }
        .canvasList()
        .navigationTitle(text.title)
        .navigationBarTitleDisplayMode(.inline)
    }

    // A widget's picture over its name.
    private struct Preview<Content: View>: View {
        let name: String
        @ViewBuilder let content: Content

        var body: some View {
            VStack(spacing: 6) {
                content
                WholeWords(name)
                    .font(.caption.weight(.medium))
                    .foregroundStyle(Color.inkSecondary)
                    .multilineTextAlignment(.center)
            }
            .frame(maxWidth: .infinity)
        }
    }

    // A Home Screen widget's rounded tile, at its own shape.
    private struct WidgetTile<Content: View>: View {
        let ratio: CGFloat
        @ViewBuilder let content: Content

        var body: some View {
            content
                .padding(14)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .aspectRatio(ratio, contentMode: .fit)
                .background(Color.surface, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                .dynamicTypeSize(...DynamicTypeSize.xxLarge)
        }
    }

    // The Lock Screen widget in white on a dark Lock Screen, as iOS tints it,
    // drawn at the widget's own size and scaled to the tile, so its words
    // fit as they do on the Lock Screen.
    private struct LockTile<Content: View>: View {
        let label: String
        @ViewBuilder let content: Content
        @State private var width: CGFloat = Self.widget.width

        private static var widget: CGSize { CGSize(width: 160, height: 72) }

        var body: some View {
            let scale = width / Self.widget.width
            VStack(spacing: 8) {
                Text(label)
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(.white.opacity(0.7))
                Color.clear
                    .frame(maxWidth: .infinity)
                    .frame(height: Self.widget.height * scale)
                    .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
                    .overlay {
                        content
                            .frame(width: Self.widget.width, height: Self.widget.height, alignment: .leading)
                            .foregroundStyle(.white.opacity(0.92))
                            .scaleEffect(scale)
                    }
            }
            .padding(12)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .aspectRatio(1, contentMode: .fit)
            .background(
                LinearGradient(colors: [Color(hex: "#1c1a33"), Color(hex: "#3a3f6b")], startPoint: .top, endPoint: .bottom),
                in: RoundedRectangle(cornerRadius: 22, style: .continuous)
            )
            .environment(\.colorScheme, .dark)
            .dynamicTypeSize(...DynamicTypeSize.xxLarge)
        }
    }
}
