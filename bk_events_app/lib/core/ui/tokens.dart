import 'package:flutter/material.dart';

/// Design tokens for the customer app. Every colour, size, radius, shadow and motion value lives here;
/// screens read them through `context.tokens` / the [ThemeData] built in `core/theme.dart`.
///
/// Same family as the partner app (Peacock primary, Marigold only for "waiting", cool paper), with a
/// customer voice: Lotus is the celebration colour — saved services, confirmed moments, the booking
/// success screen — and nothing else.
abstract final class Palette {
  static const peacock = Color(0xFF0B6E69);
  static const peacockDeep = Color(0xFF07504C);
  static const peacockLight = Color(0xFF5CC6BA);
  static const lotus = Color(0xFFB8436B);
  static const lotusLight = Color(0xFFF08DAE);
  static const marigold = Color(0xFFE39A2D);
  static const marigoldLight = Color(0xFFF0B85F);
  static const ink = Color(0xFF17212B);
  static const slate = Color(0xFF55636F);
  static const paper = Color(0xFFF3F6F5);
  static const white = Color(0xFFFFFFFF);
  static const hairline = Color(0xFFDDE4E2);
  static const leaf = Color(0xFF2F7D52);
  static const sindoor = Color(0xFFC2412D);
  static const indigo = Color(0xFF3F5F8A);
  static const star = Color(0xFFD9A21B);

  // Dark
  static const night = Color(0xFF0D1514);
  static const nightSurface = Color(0xFF15201F);
  static const nightRaised = Color(0xFF1C2928);
  static const nightHairline = Color(0xFF2A3937);
  static const mist = Color(0xFFE3ECEA);
  static const mistMuted = Color(0xFF9AAEAB);
}

/// 4-pt spacing scale.
abstract final class Space {
  static const xxs = 4.0;
  static const xs = 8.0;
  static const sm = 12.0;
  static const md = 16.0;
  static const lg = 20.0;
  static const xl = 24.0;
  static const xxl = 32.0;
  static const xxxl = 48.0;

  /// Horizontal page gutter.
  static const gutter = 16.0;
}

/// Radius hierarchy: controls < cards < photos/hero panels < sheets.
abstract final class Radii {
  static const sm = 8.0;
  static const control = 12.0;
  static const card = 18.0;
  static const hero = 24.0;
  static const sheet = 28.0;
  static const pill = 999.0;

  static BorderRadius get rSm => BorderRadius.circular(sm);
  static BorderRadius get rControl => BorderRadius.circular(control);
  static BorderRadius get rCard => BorderRadius.circular(card);
  static BorderRadius get rHero => BorderRadius.circular(hero);
}

/// Elevation levels for [raised].
abstract final class Elevation {
  static const flat = 0.0;
  static const card = .7;
  static const raised = 1.0;
  static const floating = 1.6;
}

/// Motion: short for feedback, medium for state changes, long for entrances/pages.
abstract final class Motion {
  static const instant = Duration(milliseconds: 90);
  static const short = Duration(milliseconds: 160);
  static const medium = Duration(milliseconds: 260);
  static const long = Duration(milliseconds: 420);
  static const page = Duration(milliseconds: 340);
  static const celebrate = Duration(milliseconds: 1400);

  /// Stagger between list items on entrance; capped so long lists don't drag.
  static const stagger = Duration(milliseconds: 45);
  static const maxStaggerItems = 8;

  /// Material 3 "emphasized decelerate": fast start, long settle.
  static const emphasized = Cubic(0.05, 0.7, 0.1, 1.0);
  static const standard = Cubic(0.2, 0.0, 0.0, 1.0);
  static const exit = Cubic(0.3, 0.0, 0.8, 0.15);
  static const spring = Curves.easeOutBack;

  static bool reduced(BuildContext context) => MediaQuery.maybeDisableAnimationsOf(context) ?? false;

  /// [d] or zero when the user asked for reduced motion.
  static Duration of(BuildContext context, Duration d) => reduced(context) ? Duration.zero : d;
}

/// Tabular figures for money, times and counts so digits don't jitter.
const tabular = [FontFeature.tabularFigures()];

/// Semantic colours not covered by [ColorScheme].
@immutable
class BkTokens extends ThemeExtension<BkTokens> {
  const BkTokens({
    required this.waiting,
    required this.waitingSoft,
    required this.onWaitingSoft,
    required this.success,
    required this.successSoft,
    required this.onSuccessSoft,
    required this.danger,
    required this.dangerSoft,
    required this.onDangerSoft,
    required this.info,
    required this.infoSoft,
    required this.onInfoSoft,
    required this.celebrate,
    required this.celebrateSoft,
    required this.onCelebrateSoft,
    required this.star,
    required this.neutralSoft,
    required this.hairline,
    required this.muted,
    required this.card,
    required this.heroStart,
    required this.heroEnd,
    required this.onHero,
    required this.skeleton,
    required this.skeletonHighlight,
    required this.shadow,
    required this.photoScrim,
  });

  final Color waiting, waitingSoft, onWaitingSoft;
  final Color success, successSoft, onSuccessSoft;
  final Color danger, dangerSoft, onDangerSoft;
  final Color info, infoSoft, onInfoSoft;
  final Color celebrate, celebrateSoft, onCelebrateSoft;
  final Color star;
  final Color neutralSoft, hairline, muted, card;
  final Color heroStart, heroEnd, onHero;
  final Color skeleton, skeletonHighlight;
  final Color shadow, photoScrim;

  static const light = BkTokens(
    waiting: Palette.marigold,
    waitingSoft: Color(0xFFFCEFD9),
    onWaitingSoft: Color(0xFF7A4A06),
    success: Palette.leaf,
    successSoft: Color(0xFFE1F1E7),
    onSuccessSoft: Color(0xFF1D5636),
    danger: Palette.sindoor,
    dangerSoft: Color(0xFFFBE5E1),
    onDangerSoft: Color(0xFF7D2618),
    info: Palette.indigo,
    infoSoft: Color(0xFFE3EAF4),
    onInfoSoft: Color(0xFF233B5C),
    celebrate: Palette.lotus,
    celebrateSoft: Color(0xFFFBE4EC),
    onCelebrateSoft: Color(0xFF6E1F3B),
    star: Palette.star,
    neutralSoft: Color(0xFFE8EEEC),
    hairline: Palette.hairline,
    muted: Palette.slate,
    card: Palette.white,
    heroStart: Palette.peacock,
    heroEnd: Palette.peacockDeep,
    onHero: Palette.white,
    skeleton: Color(0xFFE3E9E7),
    skeletonHighlight: Color(0xFFF4F7F6),
    shadow: Color(0x1F0B6E69),
    photoScrim: Color(0xB3081B1A),
  );

  static const dark = BkTokens(
    waiting: Palette.marigoldLight,
    waitingSoft: Color(0xFF3A2C14),
    onWaitingSoft: Color(0xFFF6D49C),
    success: Color(0xFF6CC495),
    successSoft: Color(0xFF173226),
    onSuccessSoft: Color(0xFFB4E5C8),
    danger: Color(0xFFF08A76),
    dangerSoft: Color(0xFF3B1D18),
    onDangerSoft: Color(0xFFF8C3B8),
    info: Color(0xFFA8C6F0),
    infoSoft: Color(0xFF1B2838),
    onInfoSoft: Color(0xFFC9DBF5),
    celebrate: Palette.lotusLight,
    celebrateSoft: Color(0xFF3A1A26),
    onCelebrateSoft: Color(0xFFF8C6D7),
    star: Color(0xFFF0C24B),
    neutralSoft: Palette.nightRaised,
    hairline: Palette.nightHairline,
    muted: Palette.mistMuted,
    card: Palette.nightSurface,
    heroStart: Color(0xFF0F5C58),
    heroEnd: Color(0xFF0A3B38),
    onHero: Palette.white,
    skeleton: Color(0xFF1E2B2A),
    skeletonHighlight: Color(0xFF283836),
    shadow: Color(0x66000000),
    photoScrim: Color(0xCC050C0B),
  );

  @override
  BkTokens copyWith() => this;

  @override
  BkTokens lerp(ThemeExtension<BkTokens>? other, double t) {
    if (other is! BkTokens) return this;
    Color l(Color a, Color b) => Color.lerp(a, b, t)!;
    return BkTokens(
      waiting: l(waiting, other.waiting),
      waitingSoft: l(waitingSoft, other.waitingSoft),
      onWaitingSoft: l(onWaitingSoft, other.onWaitingSoft),
      success: l(success, other.success),
      successSoft: l(successSoft, other.successSoft),
      onSuccessSoft: l(onSuccessSoft, other.onSuccessSoft),
      danger: l(danger, other.danger),
      dangerSoft: l(dangerSoft, other.dangerSoft),
      onDangerSoft: l(onDangerSoft, other.onDangerSoft),
      info: l(info, other.info),
      infoSoft: l(infoSoft, other.infoSoft),
      onInfoSoft: l(onInfoSoft, other.onInfoSoft),
      celebrate: l(celebrate, other.celebrate),
      celebrateSoft: l(celebrateSoft, other.celebrateSoft),
      onCelebrateSoft: l(onCelebrateSoft, other.onCelebrateSoft),
      star: l(star, other.star),
      neutralSoft: l(neutralSoft, other.neutralSoft),
      hairline: l(hairline, other.hairline),
      muted: l(muted, other.muted),
      card: l(card, other.card),
      heroStart: l(heroStart, other.heroStart),
      heroEnd: l(heroEnd, other.heroEnd),
      onHero: l(onHero, other.onHero),
      skeleton: l(skeleton, other.skeleton),
      skeletonHighlight: l(skeletonHighlight, other.skeletonHighlight),
      shadow: l(shadow, other.shadow),
      photoScrim: l(photoScrim, other.photoScrim),
    );
  }
}

extension TokensX on BuildContext {
  BkTokens get tokens => Theme.of(this).extension<BkTokens>() ?? BkTokens.light;
  ColorScheme get colors => Theme.of(this).colorScheme;
  TextTheme get text => Theme.of(this).textTheme;
  bool get isDark => Theme.of(this).brightness == Brightness.dark;
}

/// Soft, brand-tinted elevation (never the generic grey drop shadow).
List<BoxShadow> raised(BuildContext context, {double level = Elevation.raised}) => [
      BoxShadow(color: context.tokens.shadow, blurRadius: 18 * level, offset: Offset(0, 6 * level), spreadRadius: -6),
    ];
