import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../core/ui/tokens.dart';

/// Six boxes over one real (invisible) text field, so SMS autofill, paste and the number pad all work.
/// The active box lights up; each digit pops in as it's typed.
class OtpField extends StatefulWidget {
  const OtpField({super.key, required this.controller, required this.onChanged, this.length = 6, this.enabled = true, this.error = false});
  final TextEditingController controller;
  final ValueChanged<String> onChanged;
  final int length;
  final bool enabled;
  final bool error;

  @override
  State<OtpField> createState() => _OtpFieldState();
}

class _OtpFieldState extends State<OtpField> {
  final _focus = FocusNode();

  @override
  void initState() {
    super.initState();
    _focus.addListener(() => setState(() {}));
  }

  @override
  void dispose() {
    _focus.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final cs = context.colors;
    final tk = context.tokens;
    final code = widget.controller.text;
    final reduced = Motion.reduced(context);
    return Semantics(
      label: 'One-time code, ${widget.length} digits',
      child: Stack(children: [
        Row(children: [
          for (var i = 0; i < widget.length; i++) ...[
            if (i > 0) SizedBox(width: i == widget.length ~/ 2 ? Space.md : Space.xs),
            Expanded(
              child: AnimatedContainer(
                duration: reduced ? Duration.zero : Motion.short,
                curve: Motion.standard,
                height: 58,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  color: i < code.length ? cs.primaryContainer.withValues(alpha: .45) : (Theme.of(context).brightness == Brightness.dark ? cs.surfaceContainerLow : Palette.white),
                  borderRadius: Radii.rControl,
                  border: Border.all(
                    color: widget.error
                        ? cs.error
                        : (_focus.hasFocus && i == code.length.clamp(0, widget.length - 1) ? cs.primary : tk.hairline),
                    width: _focus.hasFocus && i == code.length.clamp(0, widget.length - 1) ? 1.8 : 1.2,
                  ),
                ),
                child: AnimatedSwitcher(
                  duration: reduced ? Duration.zero : Motion.short,
                  transitionBuilder: (c, a) => ScaleTransition(scale: Tween(begin: .4, end: 1.0).animate(CurvedAnimation(parent: a, curve: Motion.spring)), child: FadeTransition(opacity: a, child: c)),
                  child: Text(
                    i < code.length ? code[i] : '',
                    key: ValueKey('$i-${i < code.length ? code[i] : ''}'),
                    style: context.text.headlineSmall?.copyWith(fontFeatures: tabular),
                  ),
                ),
              ),
            ),
          ],
        ]),
        Positioned.fill(
          child: Opacity(
            opacity: 0,
            child: TextField(
              controller: widget.controller,
              focusNode: _focus,
              autofocus: true,
              enabled: widget.enabled,
              keyboardType: TextInputType.number,
              autofillHints: const [AutofillHints.oneTimeCode],
              showCursor: false,
              enableInteractiveSelection: false,
              inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(widget.length)],
              decoration: const InputDecoration(border: InputBorder.none, filled: false, counterText: '', contentPadding: EdgeInsets.zero),
              onChanged: widget.onChanged,
            ),
          ),
        ),
      ]),
    );
  }
}
