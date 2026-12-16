import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api/api_exception.dart';
import '../../core/providers.dart';
import '../../core/widgets/common.dart';
import 'otp_field.dart';

/// Address typed at sign-up, prefilled into the business details form.
class SignupAddressNotifier extends Notifier<String?> {
  @override
  String? build() => null;
  void set(String? v) => state = v;
}

final signupAddressProvider = NotifierProvider<SignupAddressNotifier, String?>(SignupAddressNotifier.new);

/// What the vendor types on the sign-up screen; sent as-is to start and verify.
class SignupForm {
  SignupForm({required this.fullName, required this.phone, required this.email, required this.address, required this.password});
  final String fullName, phone, email, address, password;

  String get digits => phone.replaceAll(RegExp(r'\D'), '');

  Map<String, dynamic> toJson() => {
        'full_name': fullName.trim(),
        'phone': '+91$digits',
        'email': email.trim().toLowerCase(),
        'address': address.trim(),
        'password': password,
      };

  /// Field → message; empty when the form can be submitted.
  Map<String, String> errors({required String confirm}) => {
        if (fullName.trim().length < 2) 'fullName': 'Enter your full name',
        if (!RegExp(r'^[6-9]\d{9}$').hasMatch(digits)) 'phone': 'Enter a 10-digit Indian mobile number',
        if (!RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]+$').hasMatch(email.trim())) 'email': 'Enter a valid email',
        if (address.trim().length < 5) 'address': 'Enter your address',
        if (password.length < 10) 'password': 'At least 10 characters',
        if (confirm != password) 'confirm': 'Passwords do not match',
      };
}

/// Partner sign-up: details → OTP to the mobile → account. Business details come next (onboarding).
class SignupScreen extends ConsumerStatefulWidget {
  const SignupScreen({super.key});
  @override
  ConsumerState<SignupScreen> createState() => _SignupScreenState();
}

class _SignupScreenState extends ConsumerState<SignupScreen> {
  final _name = TextEditingController();
  final _phone = TextEditingController();
  final _email = TextEditingController();
  final _address = TextEditingController();
  final _password = TextEditingController();
  final _confirm = TextEditingController();
  final _code = TextEditingController();
  bool _otpStep = false, _busy = false, _hide = true;
  String? _error;
  int _resendIn = 0;
  Timer? _timer;

  SignupForm get _form => SignupForm(fullName: _name.text, phone: _phone.text, email: _email.text, address: _address.text, password: _password.text);

  @override
  void dispose() {
    _timer?.cancel();
    for (final c in [_name, _phone, _email, _address, _password, _confirm, _code]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _run(Future<void> Function() f) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await f();
    } catch (e) {
      if (mounted) setState(() => _error = ApiException.from(e).message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _startTimer() {
    _resendIn = 30;
    _timer?.cancel();
    _timer = Timer.periodic(const Duration(seconds: 1), (t) {
      if (!mounted) return t.cancel();
      setState(() => _resendIn = _resendIn > 0 ? _resendIn - 1 : 0);
      if (_resendIn == 0) t.cancel();
    });
  }

  Future<void> _send() => _run(() async {
        await ref.read(sessionProvider.notifier).startSignup(_form.toJson());
        setState(() => _otpStep = true);
        _startTimer();
      });

  Future<void> _verify() => _run(() async {
        ref.read(signupAddressProvider.notifier).set(_address.text.trim());
        await ref.read(sessionProvider.notifier).completeSignup(_form.toJson(), _code.text);
        // The router moves the signed-in user on to the business details form.
      });

  Widget _field(TextEditingController c, String label,
          {String? error, TextInputType? type, bool obscure = false, List<TextInputFormatter>? formatters, String? prefix, int maxLines = 1, Widget? suffix, IconData? icon, Iterable<String>? hints}) =>
      Padding(
        padding: const EdgeInsets.only(bottom: Space.sm),
        child: TextField(
          controller: c,
          keyboardType: type,
          obscureText: obscure,
          maxLines: maxLines,
          inputFormatters: formatters,
          autofillHints: hints,
          style: type == TextInputType.phone ? const TextStyle(fontFeatures: tabular, letterSpacing: 1) : null,
          decoration: InputDecoration(labelText: label, prefixText: prefix, errorText: error, suffixIcon: suffix, prefixIcon: icon == null ? null : Icon(icon)),
          onChanged: (_) => setState(() {}),
        ),
      );

  @override
  Widget build(BuildContext context) {
    final t = context.text;
    final errors = _form.errors(confirm: _confirm.text);
    // Show a field's error only once the user has typed in it.
    String? shown(String key, TextEditingController c) => c.text.isEmpty ? null : errors[key];
    // How many of the six fields are valid — drives the "ready" bar above the button.
    final filled = 6 - errors.length;
    return Scaffold(
      appBar: AppBar(title: const Text('Become a partner')),
      body: SafeArea(
        top: false,
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(Space.gutter, Space.xs, Space.gutter, Space.xl),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 460),
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                _Steps(current: _otpStep ? 1 : 0),
                const SizedBox(height: Space.xl),
                FadeSwitch(
                  child: KeyedSubtree(
                    key: ValueKey(_otpStep),
                    child: !_otpStep
                        ? Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                            Text('Create your account', style: t.headlineSmall),
                            const SizedBox(height: Space.xxs),
                            Text('You will add your business details next.', style: t.bodyMedium?.copyWith(color: context.tokens.muted)),
                            const SizedBox(height: Space.lg),
                            _field(_name, 'Full name', error: shown('fullName', _name), icon: Icons.person_outline, hints: const [AutofillHints.name]),
                            _field(_phone, 'Mobile number',
                                error: shown('phone', _phone),
                                type: TextInputType.phone,
                                prefix: '+91 ',
                                icon: Icons.smartphone_outlined,
                                hints: const [AutofillHints.telephoneNumber],
                                formatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(10)]),
                            _field(_email, 'Email', error: shown('email', _email), type: TextInputType.emailAddress, icon: Icons.mail_outline, hints: const [AutofillHints.email]),
                            _field(_address, 'Address', error: shown('address', _address), type: TextInputType.streetAddress, maxLines: 2, icon: Icons.place_outlined),
                            _field(_password, 'Password',
                                error: shown('password', _password),
                                obscure: _hide,
                                icon: Icons.lock_outline,
                                hints: const [AutofillHints.newPassword],
                                suffix: IconButton(
                                    tooltip: _hide ? 'Show password' : 'Hide password',
                                    icon: AnimatedSwitcher(
                                      duration: Motion.of(context, Motion.short),
                                      transitionBuilder: (c, a) => RotationTransition(turns: Tween(begin: .75, end: 1.0).animate(a), child: FadeTransition(opacity: a, child: c)),
                                      child: Icon(_hide ? Icons.visibility : Icons.visibility_off, key: ValueKey(_hide)),
                                    ),
                                    onPressed: () => setState(() => _hide = !_hide))),
                            _StrengthMeter(password: _password.text),
                            _field(_confirm, 'Confirm password', error: shown('confirm', _confirm), obscure: _hide, icon: Icons.lock_reset_outlined),
                            const SizedBox(height: Space.xs),
                            Row(children: [
                              Expanded(child: SmoothProgress(value: filled / 6, minHeight: 4)),
                              const SizedBox(width: Space.sm),
                              Text('$filled of 6', style: t.labelSmall?.copyWith(fontFeatures: tabular)),
                            ]),
                            const SizedBox(height: Space.md),
                            PrimaryButton(label: _busy ? 'Sending OTP…' : 'Continue', busy: _busy, onPressed: errors.isEmpty && !_busy ? _send : null),
                          ])
                        : Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                            Text('Verify your mobile', style: t.headlineSmall),
                            const SizedBox(height: Space.xxs),
                            Text('Enter the 6-digit code sent to ${_form.toJson()['phone']}', style: t.bodyMedium?.copyWith(color: context.tokens.muted, fontFeatures: tabular)),
                            const SizedBox(height: Space.lg),
                            OtpField(
                              controller: _code,
                              enabled: !_busy,
                              error: _error != null,
                              onChanged: (v) {
                                setState(() {});
                                if (v.length == 6 && !_busy) _verify();
                              },
                            ),
                            const SizedBox(height: Space.lg),
                            PrimaryButton(label: _busy ? 'Verifying…' : 'Verify & continue', busy: _busy, onPressed: _code.text.length == 6 && !_busy ? _verify : null),
                            const SizedBox(height: Space.xs),
                            Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
                              TextButton.icon(
                                  icon: const Icon(Icons.edit_outlined, size: 18),
                                  onPressed: _busy
                                      ? null
                                      : () => setState(() {
                                            _otpStep = false;
                                            _error = null;
                                            _code.clear();
                                          }),
                                  label: const Text('Edit details')),
                              TextButton(
                                onPressed: _resendIn > 0 || _busy ? null : _send,
                                child: Text(_resendIn > 0 ? 'Resend in ${_resendIn}s' : 'Resend code', style: const TextStyle(fontFeatures: tabular)),
                              ),
                            ]),
                          ]),
                  ),
                ),
                Collapse(
                  show: _error != null,
                  child: Padding(padding: const EdgeInsets.only(top: Space.md), child: InfoBanner(icon: Icons.error_outline, tone: Tone.danger, text: _error ?? '')),
                ),
              ]),
            ),
          ),
        ),
      ),
    );
  }
}

/// Account → Verify → Business: the three steps of joining, with the current one highlighted.
class _Steps extends StatelessWidget {
  const _Steps({required this.current});
  final int current;

  static const _labels = ['Account', 'Verify', 'Business'];

  @override
  Widget build(BuildContext context) {
    final cs = context.colors;
    final tk = context.tokens;
    final d = Motion.of(context, Motion.long);
    return Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
      for (var i = 0; i < _labels.length; i++) ...[
        if (i > 0)
          Expanded(
            child: Container(
              height: 2,
              margin: const EdgeInsets.fromLTRB(Space.xs, 12, Space.xs, 0),
              decoration: BoxDecoration(color: tk.hairline, borderRadius: BorderRadius.circular(1)),
              alignment: Alignment.centerLeft,
              child: AnimatedFractionallySizedBox(
                duration: d,
                curve: Motion.emphasized,
                widthFactor: i <= current ? 1 : 0,
                child: Container(color: cs.primary),
              ),
            ),
          ),
        Column(mainAxisSize: MainAxisSize.min, children: [
          AnimatedContainer(
            duration: d,
            curve: Motion.emphasized,
            width: 26,
            height: 26,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: i < current ? cs.primary : (i == current ? cs.primaryContainer : Colors.transparent),
              border: Border.all(color: i <= current ? cs.primary : tk.hairline, width: 1.5),
            ),
            child: i < current
                ? Icon(Icons.check, size: 15, color: cs.onPrimary)
                : Text('${i + 1}', style: context.text.labelMedium?.copyWith(color: i == current ? cs.onPrimaryContainer : tk.muted)),
          ),
          const SizedBox(height: 4),
          Text(_labels[i], style: context.text.labelMedium?.copyWith(color: i <= current ? cs.onSurface : tk.muted)),
        ]),
      ],
    ]);
  }
}

/// Visual guide only — the rule that matters is still "at least 10 characters".
class _StrengthMeter extends StatelessWidget {
  const _StrengthMeter({required this.password});
  final String password;

  @override
  Widget build(BuildContext context) {
    final p = password;
    var score = 0;
    if (p.length >= 10) score++;
    if (p.length >= 14) score++;
    if (RegExp(r'[A-Z]').hasMatch(p) && RegExp(r'[a-z]').hasMatch(p)) score++;
    if (RegExp(r'\d').hasMatch(p) && RegExp(r'[^A-Za-z0-9]').hasMatch(p)) score++;
    final tk = context.tokens;
    final (label, color) = switch (score) {
      0 || 1 => ('Weak', tk.danger),
      2 => ('Fair', tk.waiting),
      3 => ('Good', tk.success),
      _ => ('Strong', tk.success),
    };
    return Collapse(
      show: p.isNotEmpty,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(Space.xxs, 0, Space.xxs, Space.sm),
        child: Row(children: [
          for (var i = 0; i < 4; i++) ...[
            if (i > 0) const SizedBox(width: 4),
            Expanded(
              child: AnimatedContainer(
                duration: Motion.of(context, Motion.medium),
                curve: Motion.standard,
                height: 4,
                decoration: BoxDecoration(color: i < score.clamp(1, 4) ? color : tk.hairline, borderRadius: BorderRadius.circular(2)),
              ),
            ),
          ],
          const SizedBox(width: Space.sm),
          SizedBox(width: 48, child: Text(label, style: context.text.labelSmall?.copyWith(color: color))),
        ]),
      ),
    );
  }
}
