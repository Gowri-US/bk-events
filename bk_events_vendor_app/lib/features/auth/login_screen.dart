import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/api/api_exception.dart';
import '../../core/providers.dart';
import '../../core/widgets/common.dart';
import 'otp_field.dart';

/// Partner login: phone → 6-digit OTP (+91), or email + password. New partners sign up from here.
class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key});
  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  final _phone = TextEditingController();
  final _code = TextEditingController();
  final _email = TextEditingController();
  final _password = TextEditingController();
  bool _emailMode = false;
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
    _email.dispose();
    _password.dispose();
    super.dispose();
  }

  String get _digits => _phone.text.replaceAll(RegExp(r'\D'), '');
  String get _e164 => '+91$_digits';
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
        await ref.read(sessionProvider.notifier).sendOtp(_e164);
        setState(() {
          _sentTo = _e164;
          _resendIn = 30;
        });
        _timer?.cancel();
        _timer = Timer.periodic(const Duration(seconds: 1), (t) {
          if (!mounted) return t.cancel();
          setState(() => _resendIn = _resendIn > 0 ? _resendIn - 1 : 0);
          if (_resendIn == 0) t.cancel();
        });
      });

  bool get _emailOk => RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]+$').hasMatch(_email.text.trim()) && _password.text.isNotEmpty;
  Future<void> _loginEmail() => _run(() => ref.read(sessionProvider.notifier).loginEmail(_email.text, _password.text));

  Future<void> _verify() => _run(() => ref.read(sessionProvider.notifier).verifyOtp(_sentTo!, _code.text));

  @override
  Widget build(BuildContext context) {
    final t = context.text;
    final step = _sentTo != null ? 'otp' : (_emailMode ? 'email' : 'phone');
    return Scaffold(
      body: LayoutBuilder(
        builder: (context, box) => SingleChildScrollView(
          child: ConstrainedBox(
            constraints: BoxConstraints(minHeight: box.maxHeight),
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              _Hero(compact: _sentTo != null),
              Center(
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 440),
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(Space.gutter, Space.xl, Space.gutter, Space.lg),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                      Collapse(
                        show: _sentTo == null,
                        child: Padding(
                          padding: const EdgeInsets.only(bottom: Space.lg),
                          child: SegmentedButton<bool>(
                            showSelectedIcon: false,
                            segments: const [
                              ButtonSegment(value: false, icon: Icon(Icons.smartphone_outlined, size: 18), label: Text('Mobile OTP')),
                              ButtonSegment(value: true, icon: Icon(Icons.alternate_email, size: 18), label: Text('Email')),
                            ],
                            selected: {_emailMode},
                            onSelectionChanged: (v) => setState(() => (_emailMode = v.first, _error = null)),
                          ),
                        ),
                      ),
                      FadeSwitch(child: KeyedSubtree(key: ValueKey(step), child: _stepBody(step, t))),
                      Collapse(
                        show: _error != null,
                        child: Padding(
                          padding: const EdgeInsets.only(top: Space.md),
                          child: InfoBanner(icon: Icons.error_outline, tone: Tone.danger, text: _error ?? ''),
                        ),
                      ),
                    ]),
                  ),
                ),
              ),
              Collapse(
                show: _sentTo == null,
                child: Padding(
                  padding: const EdgeInsets.only(bottom: Space.xl),
                  child: Column(children: [
                    Text('Run a hall, kitchen, studio or decor team?', style: t.bodySmall, textAlign: TextAlign.center),
                    TextButton(onPressed: _busy ? null : () => context.push('/signup'), child: const Text('New partner? Sign up')),
                  ]),
                ),
              ),
            ]),
          ),
        ),
      ),
    );
  }

  Widget _stepBody(String step, TextTheme t) => switch (step) {
        'email' => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            TextField(
              controller: _email,
              keyboardType: TextInputType.emailAddress,
              autofillHints: const [AutofillHints.email],
              decoration: const InputDecoration(labelText: 'Email', prefixIcon: Icon(Icons.mail_outline)),
              onChanged: (_) => setState(() {}),
            ),
            const SizedBox(height: Space.sm),
            TextField(
              controller: _password,
              obscureText: true,
              autofillHints: const [AutofillHints.password],
              decoration: const InputDecoration(labelText: 'Password', prefixIcon: Icon(Icons.lock_outline)),
              onChanged: (_) => setState(() {}),
              onSubmitted: (_) {
                if (_emailOk && !_busy) _loginEmail();
              },
            ),
            const SizedBox(height: Space.lg),
            PrimaryButton(label: _busy ? 'Logging in…' : 'Log in', busy: _busy, onPressed: _emailOk && !_busy ? _loginEmail : null),
          ]),
        'phone' => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            TextField(
              controller: _phone,
              keyboardType: TextInputType.phone,
              autofillHints: const [AutofillHints.telephoneNumber],
              style: t.bodyLarge?.copyWith(fontFeatures: tabular, letterSpacing: 1),
              inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(10)],
              decoration: InputDecoration(
                labelText: 'Mobile number',
                prefixText: '+91 ',
                suffixIcon: AnimatedOpacity(
                  opacity: _phoneOk ? 1 : 0,
                  duration: Motion.of(context, Motion.short),
                  child: Icon(Icons.check_circle, color: context.tokens.success),
                ),
              ),
              onChanged: (_) => setState(() {}),
              onSubmitted: (_) {
                if (_phoneOk && !_busy) _send();
              },
            ),
            const SizedBox(height: Space.xs),
            Text('We’ll text a 6-digit code to this number.', style: t.bodySmall),
            const SizedBox(height: Space.lg),
            PrimaryButton(label: _busy ? 'Sending…' : 'Send OTP', busy: _busy, onPressed: _phoneOk && !_busy ? _send : null),
          ]),
        _ => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text('Enter the code', style: t.headlineSmall),
            const SizedBox(height: Space.xxs),
            Text('Sent to $_sentTo', style: t.bodyMedium?.copyWith(color: context.tokens.muted, fontFeatures: tabular)),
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
            PrimaryButton(label: _busy ? 'Verifying…' : 'Verify', busy: _busy, onPressed: _code.text.length == 6 && !_busy ? _verify : null),
            const SizedBox(height: Space.xs),
            Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
              TextButton.icon(
                icon: const Icon(Icons.edit_outlined, size: 18),
                onPressed: _busy
                    ? null
                    : () => setState(() {
                          _sentTo = null;
                          _error = null;
                          _code.clear();
                        }),
                label: const Text('Change number'),
              ),
              TextButton(
                onPressed: _resendIn > 0 || _busy ? null : _send,
                child: Text(_resendIn > 0 ? 'Resend in ${_resendIn}s' : 'Resend code', style: const TextStyle(fontFeatures: tabular)),
              ),
            ]),
          ]),
      };
}

/// Peacock panel with the arch motif. Shrinks once the OTP step starts so the code boxes sit higher.
class _Hero extends StatelessWidget {
  const _Hero({required this.compact});
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final top = MediaQuery.paddingOf(context).top;
    final t = context.text;
    return AnimatedSize(
      duration: Motion.of(context, Motion.long),
      curve: Motion.emphasized,
      alignment: Alignment.topCenter,
      child: HeroPanel(
        radius: const BorderRadius.vertical(bottom: Radius.circular(Radii.sheet)),
        padding: EdgeInsets.fromLTRB(Space.gutter, top + Space.xl, Space.gutter, compact ? Space.xl : Space.xxl + Space.md),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const BrandMark(size: 46),
          SizedBox(height: compact ? Space.md : Space.xxl),
          Text('BK Events for Partners', style: (compact ? t.headlineSmall : t.headlineLarge)?.copyWith(color: Colors.white)),
          if (!compact) ...[
            const SizedBox(height: Space.xs),
            Text('Answer requests, keep your calendar right and get paid, all from one app.',
                style: t.bodyLarge?.copyWith(color: Colors.white.withValues(alpha: .82))),
          ],
        ]),
      ),
    );
  }
}
