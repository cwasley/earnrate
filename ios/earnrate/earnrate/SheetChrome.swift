import SwiftUI

// A sheet's two fixed controls (tests/ios-sheets.test.ts): the ✕ at its top
// left, and one filled button in the bar at its bottom, with any second
// choice as plain text under it.

struct SheetClose: ToolbarContent {
    var disabled = false
    let close: () -> Void

    var body: some ToolbarContent {
        ToolbarItem(placement: .cancellationAction) {
            Button("Close", systemImage: "xmark", action: close)
                .disabled(disabled)
                .tint(Color("AccentColor"))
        }
    }
}

extension View {
    // Goes on the sheet's own page, inside its NavigationStack, so a page
    // pushed over it has no bar.
    func sheetBar<Buttons: View>(_ shown: Bool = true, @ViewBuilder buttons: () -> Buttons) -> some View {
        safeAreaBar(edge: .bottom) {
            if shown {
                VStack(spacing: 4) { buttons() }
                    // Any larger, on the smallest phone, and its wrapped
                    // words leave no room for the field over the keyboard.
                    .dynamicTypeSize(...DynamicTypeSize.accessibility2)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 8)
                    .background(Color.canvas)
            }
        }
        // A sheet over another sheet loses the app's accent for the
        // system's blue.
        .tint(Color("AccentColor"))
    }
}

struct SheetButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .labelStyle(.titleAndIcon)
            .font(.headline)
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
            .foregroundStyle(enabled ? Color.onAccent : Color.inkSecondary)
            .padding(.horizontal, 20)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, minHeight: 50)
            .background(enabled ? AnyShapeStyle(Color.accentColor) : AnyShapeStyle(.fill.tertiary), in: shape)
            .background(Color.canvas, in: shape)
            .contentShape(shape)
            .opacity(configuration.isPressed ? 0.8 : 1)
    }

    private var shape: RoundedRectangle { RoundedRectangle(cornerRadius: 25, style: .continuous) }
}

struct SheetChoiceStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.subheadline.weight(.semibold))
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
            .foregroundStyle(configuration.role == .destructive ? Color.destructive : Color.accentColor)
            .frame(maxWidth: .infinity, minHeight: 44)
            .contentShape(Rectangle())
            .opacity(configuration.isPressed ? 0.6 : 1)
    }
}
