import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api/api_exception.dart';
import '../../core/providers.dart';
import '../../core/widgets/common.dart';

/// C3 + C4: phone → 6-digit OTP (Indian mobiles). Email sign-in is a secondary option.
class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key});
  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  final _phone = TextEditingController();
  final _code = TextEditingController();
  String? _sentTo;
  String? _error;
  bool _busy = false;
  int _resendIn = 0;
  Timer? _timer;

  @override
  void dispose() {
    _timer?.cancel();
    _phone.dispose();
    _code.dispose();
    super.dispose();
  }

  String get _digits => _phone.text.replaceAll(RegExp(r'\D'), '');
  bool get _phoneOk => RegExp(r'^[6-9]\d{9}$').hasMatch(_digits);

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

  Future<void> _send() => _run(() async {
        final phone = '+91$_digits';
        await ref.read(sessionProvider.notifier).sendOtp(phone);
        setState(() {
          _sentTo = phone;
          _resendIn = 30;
          _code.clear();
        });
        _timer?.cancel();
        _timer = Timer.periodic(const Duration(seconds: 1), (t) {
          if (!mounted) return t.cancel();
          setState(() => _resendIn = _resendIn > 0 ? _resendIn - 1 : 0);
          if (_resendIn == 0) t.cancel();
        });
      });

  Future<void> _verify() => _run(() => ref.read(sessionProvider.notifier).verifyOtp(_sentTo!, _code.text));

  @override
  Widget build(BuildContext context) {
    final t = context.text;
    final tk = context.tokens;
    final top = MediaQuery.paddingOf(context).top;
    return Scaffold(
      body: ListView(padding: EdgeInsets.zero, children: [
        HeroPanel(
          radius: const BorderRadius.vertical(bottom: Radius.circular(Radii.sheet)),
          padding: EdgeInsets.fromLTRB(Space.xl, top + Space.xxl, Space.xl, Space.xxl),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Reveal(child: BrandMark(size: 52)),
            const SizedBox(height: Space.xl),
            Reveal(index: 1, child: Text('BK Events', style: t.headlineMedium?.copyWith(color: tk.onHero))),
            const SizedBox(height: Space.xxs),
            Reveal(
              index: 2,
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 260),
                child: Text('Halls, caterers and decorators for every celebration, in one place.', style: t.bodyLarge?.copyWith(color: tk.onHero.withValues(alpha: .82))),
              ),
            ),
            const SizedBox(height: Space.lg),
          ]),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(Space.xl, Space.xl, Space.xl, Space.xl),
          child: FadeSwitch(child: _form(context, t, tk)),
        ),
      ]),
    );
  }

  Widget _form(BuildContext context, TextTheme t, BkTokens tk) => Column(
        key: ValueKey(_sentTo == null),
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(_sentTo == null ? 'Sign in to plan your event' : 'Enter the code', style: t.headlineSmall),
          const SizedBox(height: Space.xxs),
          Text(_sentTo == null ? 'We will send a one-time code to your mobile.' : 'Sent to $_sentTo', style: t.bodyMedium?.copyWith(color: tk.muted)),
          const SizedBox(height: Space.xl),
          if (_sentTo == null) ...[
            TextField(
              controller: _phone,
              keyboardType: TextInputType.phone,
              autofillHints: const [AutofillHints.telephoneNumber],
              inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(10)],
              decoration: const InputDecoration(labelText: 'Mobile number', prefixText: '+91  '),
              onChanged: (_) => setState(() {}),
              onSubmitted: (_) {
                if (_phoneOk && !_busy) _send();
              },
            ),
            const SizedBox(height: Space.md),
            PrimaryButton(onPressed: _phoneOk && !_busy ? _send : null, busy: _busy, label: _busy ? 'Sending…' : 'Continue'),
          ] else ...[
            TextField(
              controller: _code,
              autofocus: true,
              keyboardType: TextInputType.number,
              autofillHints: const [AutofillHints.oneTimeCode],
              textAlign: TextAlign.center,
              style: t.headlineMedium?.copyWith(letterSpacing: 14, fontFeatures: tabular),
              inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(6)],
              decoration: const InputDecoration(hintText: '6-digit code', contentPadding: EdgeInsets.symmetric(horizontal: Space.md, vertical: 18)),
              onChanged: (v) {
                setState(() {});
                if (v.length == 6 && !_busy) _verify();
              },
            ),
            const SizedBox(height: Space.sm),
            _CodeProgress(filled: _code.text.length),
            const SizedBox(height: Space.md),
            PrimaryButton(onPressed: _code.text.length == 6 && !_busy ? _verify : null, busy: _busy, label: _busy ? 'Verifying…' : 'Verify'),
            const SizedBox(height: Space.xs),
            Wrap(alignment: WrapAlignment.spaceBetween, children: [
              TextButton.icon(icon: const Icon(Icons.edit_outlined, size: 18), onPressed: _busy ? null : () => setState(() => (_sentTo = null)), label: const Text('Change number')),
              TextButton(
                onPressed: _resendIn > 0 || _busy ? null : _send,
                child: Text(_resendIn > 0 ? 'Resend in ${_resendIn}s' : 'Resend code', style: const TextStyle(fontFeatures: tabular)),
              ),
            ]),
          ],
          InlineError(_error),
          const SizedBox(height: Space.xl),
          Row(children: [
            const Expanded(child: Divider()),
            Padding(padding: const EdgeInsets.symmetric(horizontal: Space.sm), child: Text('or', style: t.bodySmall)),
            const Expanded(child: Divider()),
          ]),
          const SizedBox(height: Space.md),
          PressScale(
            child: OutlinedButton.icon(
              icon: const Icon(Icons.mail_outline_rounded),
              label: const Text('Continue with email'),
              onPressed: _busy ? null : () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const EmailAuthScreen())),
            ),
          ),
          const SizedBox(height: Space.xl),
          Text('By continuing you agree to the Terms of Service and Privacy Policy.', textAlign: TextAlign.center, style: t.bodySmall),
        ],
      );
}

/// Six short bars under the code field that fill as digits are typed.
class _CodeProgress extends StatelessWidget {
  const _CodeProgress({required this.filled});
  final int filled;

  @override
  Widget build(BuildContext context) => ExcludeSemantics(
        child: Row(children: [
          for (var i = 0; i < 6; i++) ...[
            if (i > 0) const SizedBox(width: 6),
            Expanded(
              child: AnimatedContainer(
                duration: Motion.of(context, Motion.short),
                curve: Motion.standard,
                height: 4,
                decoration: BoxDecoration(color: i < filled ? context.colors.primary : context.tokens.hairline, borderRadius: BorderRadius.circular(Radii.pill)),
              ),
            ),
          ],
        ]),
      );
}

/// Email sign-in / sign-up (POST /auth/email/login|register). Password reset isn't offered by the backend yet.
class EmailAuthScreen extends ConsumerStatefulWidget {
  const EmailAuthScreen({super.key});
  @override
  ConsumerState<EmailAuthScreen> createState() => _EmailAuthScreenState();
}

class _EmailAuthScreenState extends ConsumerState<EmailAuthScreen> {
  final _form = GlobalKey<FormState>();
  final _name = TextEditingController();
  final _email = TextEditingController();
  final _password = TextEditingController();
  bool _register = false, _busy = false, _obscure = true;
  String? _error;

  @override
  void dispose() {
    _name.dispose();
    _email.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (!_form.currentState!.validate()) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    final nav = Navigator.of(context);
    try {
      final s = ref.read(sessionProvider.notifier);
      _register ? await s.registerEmail(_name.text, _email.text, _password.text) : await s.loginEmail(_email.text, _password.text);
      if (nav.canPop()) nav.pop();
    } catch (e) {
      if (mounted) setState(() => _error = ApiException.from(e).message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(_register ? 'Create account' : 'Sign in with email')),
      body: Form(
        key: _form,
        child: ListView(padding: const EdgeInsets.all(Space.xl), children: [
          Text(_register ? 'Plan, compare and book in one place.' : 'Welcome back.', style: context.text.bodyLarge?.copyWith(color: context.tokens.muted)),
          const SizedBox(height: Space.lg),
          if (_register) ...[
            TextFormField(
              controller: _name,
              textCapitalization: TextCapitalization.words,
              decoration: const InputDecoration(labelText: 'Full name'),
              validator: (v) => (v ?? '').trim().isEmpty ? 'Enter your name' : null,
            ),
            const SizedBox(height: 12),
          ],
          TextFormField(
            controller: _email,
            keyboardType: TextInputType.emailAddress,
            autofillHints: const [AutofillHints.email],
            decoration: const InputDecoration(labelText: 'Email'),
            validator: (v) => RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$').hasMatch((v ?? '').trim()) ? null : 'Enter a valid email',
          ),
          const SizedBox(height: 12),
          TextFormField(
            controller: _password,
            obscureText: _obscure,
            autofillHints: [_register ? AutofillHints.newPassword : AutofillHints.password],
            decoration: InputDecoration(
              labelText: 'Password',
              helperText: _register ? 'At least 10 characters' : null,
              suffixIcon: IconButton(
                tooltip: _obscure ? 'Show password' : 'Hide password',
                icon: Icon(_obscure ? Icons.visibility_outlined : Icons.visibility_off_outlined),
                onPressed: () => setState(() => _obscure = !_obscure),
              ),
            ),
            validator: (v) => _register ? ((v ?? '').length < 10 ? 'Use at least 10 characters' : null) : ((v ?? '').isEmpty ? 'Enter your password' : null),
          ),
          InlineError(_error),
          const SizedBox(height: Space.lg),
          PrimaryButton(onPressed: _busy ? null : _submit, busy: _busy, label: _busy ? 'Please wait…' : (_register ? 'Create account' : 'Sign in')),
          const SizedBox(height: 8),
          TextButton(
            onPressed: _busy ? null : () => setState(() => (_register = !_register, _error = null)),
            child: Text(_register ? 'I already have an account' : 'New here? Create an account'),
          ),
          if (!_register)
            TextButton(
              onPressed: () => showDialog<void>(
                context: context,
                builder: (c) => AlertDialog(
                  title: const Text('Forgot password'),
                  content: const Text('Password reset by email is coming soon. Meanwhile, sign in with your mobile number and a one-time code.'),
                  actions: [TextButton(onPressed: () => Navigator.pop(c), child: const Text('OK'))],
                ),
              ),
              child: const Text('Forgot password?'),
            ),
        ]),
      ),
    );
  }
}
