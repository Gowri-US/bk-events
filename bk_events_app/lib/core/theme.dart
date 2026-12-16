import 'package:flutter/cupertino.dart' show CupertinoPageTransitionsBuilder;
import 'package:flutter/material.dart';

import 'ui/motion.dart';
import 'ui/tokens.dart';

/// Customer app theme, built only from `ui/tokens.dart`. Light and dark share one recipe.
class AppTheme {
  static const brand = Palette.peacock;

  static ThemeData light() => _build(
        const ColorScheme(
          brightness: Brightness.light,
          primary: Palette.peacock,
          onPrimary: Palette.white,
          primaryContainer: Color(0xFFCDEBE7),
          onPrimaryContainer: Color(0xFF00302D),
          secondary: Palette.marigold,
          onSecondary: Color(0xFF2B1A00),
          secondaryContainer: Color(0xFFFCEFD9),
          onSecondaryContainer: Color(0xFF5C3700),
          tertiary: Palette.lotus,
          tertiaryContainer: Color(0xFFFBE4EC),
          onTertiaryContainer: Color(0xFF6E1F3B),
          onTertiary: Palette.white,
          error: Palette.sindoor,
          onError: Palette.white,
          errorContainer: Color(0xFFFBE5E1),
          onErrorContainer: Color(0xFF7D2618),
          surface: Palette.paper,
          onSurface: Palette.ink,
          onSurfaceVariant: Palette.slate,
          surfaceContainerLowest: Palette.white,
          surfaceContainerLow: Color(0xFFF8FAF9),
          surfaceContainer: Palette.white,
          surfaceContainerHigh: Color(0xFFEDF2F0),
          surfaceContainerHighest: Color(0xFFE6ECEA),
          outline: Color(0xFF93A19E),
          outlineVariant: Palette.hairline,
          inverseSurface: Palette.ink,
          onInverseSurface: Color(0xFFEFF4F3),
          inversePrimary: Palette.peacockLight,
          shadow: Color(0xFF000000),
          scrim: Color(0xFF000000),
        ),
        BkTokens.light,
      );

  static ThemeData dark() => _build(
        const ColorScheme(
          brightness: Brightness.dark,
          primary: Palette.peacockLight,
          onPrimary: Color(0xFF00302D),
          primaryContainer: Color(0xFF0F4E4A),
          onPrimaryContainer: Color(0xFFBDEDE6),
          secondary: Palette.marigoldLight,
          onSecondary: Color(0xFF2B1A00),
          secondaryContainer: Color(0xFF3A2C14),
          onSecondaryContainer: Color(0xFFF6D49C),
          tertiary: Palette.lotusLight,
          tertiaryContainer: Color(0xFF3A1A26),
          onTertiaryContainer: Color(0xFFF8C6D7),
          onTertiary: Color(0xFF3A0B1C),
          error: Color(0xFFF08A76),
          onError: Color(0xFF3B0A03),
          errorContainer: Color(0xFF3B1D18),
          onErrorContainer: Color(0xFFF8C3B8),
          surface: Palette.night,
          onSurface: Palette.mist,
          onSurfaceVariant: Palette.mistMuted,
          surfaceContainerLowest: Color(0xFF0A1110),
          surfaceContainerLow: Color(0xFF111B1A),
          surfaceContainer: Palette.nightSurface,
          surfaceContainerHigh: Palette.nightRaised,
          surfaceContainerHighest: Color(0xFF243332),
          outline: Color(0xFF5F7471),
          outlineVariant: Palette.nightHairline,
          inverseSurface: Palette.mist,
          onInverseSurface: Palette.ink,
          inversePrimary: Palette.peacock,
          shadow: Color(0xFF000000),
          scrim: Color(0xFF000000),
        ),
        BkTokens.dark,
      );

  /// Type scale (≈ 1.2 ratio): tight tracking on large sizes, open tracking on small labels.
  static TextTheme _type(TextTheme base, Color ink, Color muted) {
    TextStyle s(TextStyle? b, double size, FontWeight w, double height, double tracking, {Color? color}) =>
        (b ?? const TextStyle()).copyWith(fontSize: size, fontWeight: w, height: height / size, letterSpacing: tracking, color: color ?? ink);
    return base.copyWith(
      displaySmall: s(base.displaySmall, 34, FontWeight.w700, 40, -0.8),
      headlineLarge: s(base.headlineLarge, 30, FontWeight.w700, 36, -0.6),
      headlineMedium: s(base.headlineMedium, 26, FontWeight.w700, 32, -0.5),
      headlineSmall: s(base.headlineSmall, 22, FontWeight.w700, 28, -0.3),
      titleLarge: s(base.titleLarge, 19, FontWeight.w600, 26, -0.2),
      titleMedium: s(base.titleMedium, 16, FontWeight.w600, 22, -0.1),
      titleSmall: s(base.titleSmall, 14.5, FontWeight.w600, 20, 0),
      bodyLarge: s(base.bodyLarge, 16, FontWeight.w400, 24, 0),
      bodyMedium: s(base.bodyMedium, 14.5, FontWeight.w400, 21, 0.05),
      bodySmall: s(base.bodySmall, 12.5, FontWeight.w400, 17, 0.1, color: muted),
      labelLarge: s(base.labelLarge, 15, FontWeight.w600, 20, 0.1),
      labelMedium: s(base.labelMedium, 12.5, FontWeight.w600, 16, 0.2),
      labelSmall: s(base.labelSmall, 11.5, FontWeight.w600, 14, 0.3, color: muted),
    );
  }

  static ThemeData _build(ColorScheme cs, BkTokens tk) {
    final dark = cs.brightness == Brightness.dark;
    final base = ThemeData(useMaterial3: true, colorScheme: cs, brightness: cs.brightness);
    final text = _type(base.textTheme, cs.onSurface, cs.onSurfaceVariant);
    final cardColor = tk.card;
    OutlineInputBorder border(Color c, [double w = 1]) => OutlineInputBorder(borderRadius: Radii.rControl, borderSide: BorderSide(color: c, width: w));

    return base.copyWith(
      textTheme: text,
      scaffoldBackgroundColor: cs.surface,
      extensions: [tk],
      splashFactory: InkSparkle.splashFactory,
      visualDensity: VisualDensity.standard,
      pageTransitionsTheme: const PageTransitionsTheme(builders: {
        TargetPlatform.android: SharedAxisPageTransitionsBuilder(),
        TargetPlatform.iOS: CupertinoPageTransitionsBuilder(),
        TargetPlatform.windows: SharedAxisPageTransitionsBuilder(),
        TargetPlatform.linux: SharedAxisPageTransitionsBuilder(),
        TargetPlatform.macOS: CupertinoPageTransitionsBuilder(),
      }),
      appBarTheme: AppBarTheme(
        backgroundColor: cs.surface,
        surfaceTintColor: Colors.transparent,
        foregroundColor: cs.onSurface,
        elevation: 0,
        scrolledUnderElevation: 0.5,
        shadowColor: tk.hairline,
        centerTitle: false,
        titleSpacing: Space.gutter,
        titleTextStyle: text.titleLarge,
      ),
      cardTheme: CardThemeData(
        color: cardColor,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        margin: EdgeInsets.zero,
        clipBehavior: Clip.antiAlias,
        shape: RoundedRectangleBorder(borderRadius: Radii.rCard, side: BorderSide(color: tk.hairline)),
      ),
      dividerTheme: DividerThemeData(color: tk.hairline, thickness: 1, space: 1),
      listTileTheme: ListTileThemeData(
        contentPadding: const EdgeInsets.symmetric(horizontal: Space.md),
        iconColor: cs.onSurfaceVariant,
        titleTextStyle: text.titleSmall,
        subtitleTextStyle: text.bodySmall,
        shape: RoundedRectangleBorder(borderRadius: Radii.rControl),
        minVerticalPadding: 10,
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: dark ? cs.surfaceContainerLow : Palette.white,
        isDense: false,
        contentPadding: const EdgeInsets.symmetric(horizontal: Space.md, vertical: 15),
        border: border(tk.hairline),
        enabledBorder: border(tk.hairline),
        focusedBorder: border(cs.primary, 1.6),
        errorBorder: border(cs.error),
        focusedErrorBorder: border(cs.error, 1.6),
        disabledBorder: border(tk.hairline.withValues(alpha: .5)),
        labelStyle: text.bodyMedium?.copyWith(color: cs.onSurfaceVariant),
        floatingLabelStyle: WidgetStateTextStyle.resolveWith((s) => text.labelMedium!.copyWith(color: s.contains(WidgetState.error) ? cs.error : cs.primary)),
        hintStyle: text.bodyMedium?.copyWith(color: cs.outline),
        helperStyle: text.bodySmall,
        errorStyle: text.bodySmall?.copyWith(color: cs.error),
        prefixStyle: text.bodyLarge?.copyWith(color: cs.onSurfaceVariant, fontFeatures: tabular),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          minimumSize: const Size(64, 52),
          padding: const EdgeInsets.symmetric(horizontal: Space.lg),
          shape: RoundedRectangleBorder(borderRadius: Radii.rControl),
          textStyle: text.labelLarge,
          disabledBackgroundColor: cs.onSurface.withValues(alpha: .08),
          disabledForegroundColor: cs.onSurface.withValues(alpha: .38),
          animationDuration: Motion.short,
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          minimumSize: const Size(64, 52),
          padding: const EdgeInsets.symmetric(horizontal: Space.lg),
          shape: RoundedRectangleBorder(borderRadius: Radii.rControl),
          side: BorderSide(color: tk.hairline, width: 1.2),
          foregroundColor: cs.onSurface,
          textStyle: text.labelLarge,
        ),
      ),
      textButtonTheme: TextButtonThemeData(
        style: TextButton.styleFrom(
          foregroundColor: cs.primary,
          textStyle: text.labelLarge,
          shape: RoundedRectangleBorder(borderRadius: Radii.rSm),
          padding: const EdgeInsets.symmetric(horizontal: Space.sm, vertical: Space.xs),
        ),
      ),
      iconButtonTheme: IconButtonThemeData(style: IconButton.styleFrom(shape: RoundedRectangleBorder(borderRadius: Radii.rControl))),
      floatingActionButtonTheme: FloatingActionButtonThemeData(
        backgroundColor: cs.primary,
        foregroundColor: cs.onPrimary,
        elevation: 2,
        highlightElevation: 4,
        extendedTextStyle: text.labelLarge,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
      ),
      segmentedButtonTheme: SegmentedButtonThemeData(
        style: SegmentedButton.styleFrom(
          backgroundColor: dark ? cs.surfaceContainerLow : Palette.white,
          selectedBackgroundColor: cs.primaryContainer,
          selectedForegroundColor: cs.onPrimaryContainer,
          foregroundColor: cs.onSurfaceVariant,
          side: BorderSide(color: tk.hairline),
          textStyle: text.labelLarge,
          minimumSize: const Size(0, 46),
          shape: RoundedRectangleBorder(borderRadius: Radii.rControl),
        ),
      ),
      chipTheme: ChipThemeData(
        backgroundColor: dark ? cs.surfaceContainerLow : Palette.white,
        selectedColor: cs.primaryContainer,
        side: BorderSide(color: tk.hairline),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(Radii.pill)),
        labelStyle: text.labelMedium?.copyWith(color: cs.onSurface),
        secondaryLabelStyle: text.labelMedium?.copyWith(color: cs.onPrimaryContainer),
        checkmarkColor: cs.onPrimaryContainer,
        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 6),
      ),
      tabBarTheme: TabBarThemeData(
        labelColor: cs.onPrimaryContainer,
        unselectedLabelColor: cs.onSurfaceVariant,
        labelStyle: text.labelLarge,
        unselectedLabelStyle: text.labelLarge?.copyWith(fontWeight: FontWeight.w500),
        indicatorSize: TabBarIndicatorSize.tab,
        dividerColor: Colors.transparent,
        indicator: BoxDecoration(color: cs.primaryContainer, borderRadius: BorderRadius.circular(Radii.pill)),
        splashBorderRadius: BorderRadius.circular(Radii.pill),
        labelPadding: const EdgeInsets.symmetric(horizontal: Space.md),
        overlayColor: WidgetStatePropertyAll(cs.primary.withValues(alpha: .06)),
      ),
      navigationBarTheme: NavigationBarThemeData(
        backgroundColor: dark ? cs.surfaceContainer : Palette.white,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        height: 68,
        indicatorColor: cs.primaryContainer,
        indicatorShape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
        labelBehavior: NavigationDestinationLabelBehavior.alwaysShow,
        labelTextStyle: WidgetStateProperty.resolveWith((s) => text.labelSmall?.copyWith(
              color: s.contains(WidgetState.selected) ? cs.onSurface : cs.onSurfaceVariant,
              fontWeight: s.contains(WidgetState.selected) ? FontWeight.w700 : FontWeight.w500,
            )),
        iconTheme: WidgetStateProperty.resolveWith((s) => IconThemeData(size: 24, color: s.contains(WidgetState.selected) ? cs.onPrimaryContainer : cs.onSurfaceVariant)),
      ),
      bottomSheetTheme: BottomSheetThemeData(
        backgroundColor: dark ? cs.surfaceContainer : Palette.white,
        surfaceTintColor: Colors.transparent,
        showDragHandle: true,
        dragHandleColor: tk.hairline,
        shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(Radii.sheet))),
      ),
      dialogTheme: DialogThemeData(
        backgroundColor: dark ? cs.surfaceContainer : Palette.white,
        surfaceTintColor: Colors.transparent,
        shape: RoundedRectangleBorder(borderRadius: Radii.rHero),
        titleTextStyle: text.titleLarge,
        contentTextStyle: text.bodyMedium?.copyWith(color: cs.onSurfaceVariant),
      ),
      popupMenuTheme: PopupMenuThemeData(
        color: dark ? cs.surfaceContainerHigh : Palette.white,
        surfaceTintColor: Colors.transparent,
        shape: RoundedRectangleBorder(borderRadius: Radii.rControl, side: BorderSide(color: tk.hairline)),
        textStyle: text.bodyMedium,
        elevation: 3,
      ),
      snackBarTheme: SnackBarThemeData(
        behavior: SnackBarBehavior.floating,
        backgroundColor: cs.inverseSurface,
        contentTextStyle: text.bodyMedium?.copyWith(color: cs.onInverseSurface),
        shape: RoundedRectangleBorder(borderRadius: Radii.rControl),
        insetPadding: const EdgeInsets.fromLTRB(Space.md, 0, Space.md, Space.md),
      ),
      switchTheme: SwitchThemeData(
        thumbColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? cs.onPrimary : cs.outline),
        trackColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? cs.primary : cs.surfaceContainerHighest),
        trackOutlineColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? Colors.transparent : tk.hairline),
      ),
      progressIndicatorTheme: ProgressIndicatorThemeData(
        color: cs.primary,
        linearTrackColor: cs.primaryContainer.withValues(alpha: .6),
        linearMinHeight: 6,
        borderRadius: BorderRadius.circular(Radii.pill),
        // ignore: deprecated_member_use
        year2023: false,
      ),
      badgeTheme: BadgeThemeData(backgroundColor: tk.waiting, textColor: const Color(0xFF2B1A00), textStyle: text.labelSmall?.copyWith(fontFeatures: tabular)),
      tooltipTheme: TooltipThemeData(
        decoration: BoxDecoration(color: cs.inverseSurface, borderRadius: Radii.rSm),
        textStyle: text.labelMedium?.copyWith(color: cs.onInverseSurface),
      ),
      radioTheme: RadioThemeData(fillColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? cs.primary : cs.outline)),
      checkboxTheme: CheckboxThemeData(shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(5))),
      timePickerTheme: TimePickerThemeData(shape: RoundedRectangleBorder(borderRadius: Radii.rHero)),
      datePickerTheme: DatePickerThemeData(shape: RoundedRectangleBorder(borderRadius: Radii.rHero), surfaceTintColor: Colors.transparent),
    );
  }
}
