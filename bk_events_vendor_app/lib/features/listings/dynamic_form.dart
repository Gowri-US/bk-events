import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../core/format.dart';
import '../../core/widgets/common.dart';
import 'listing_repository.dart';

/// Renders category-defined fields (docs/04 7.1) and validates them client-side with the same rules
/// the server compiles to JSON Schema. Values are edited in place in [values].
class DynamicForm extends StatefulWidget {
  const DynamicForm({super.key, required this.attributes, required this.values, required this.onChanged});
  final List<AttrDef> attributes;
  final Map<String, dynamic> values;
  final VoidCallback onChanged;

  /// Error per key for the current values (null = valid). Required fields are only enforced on submit.
  static Map<String, String> validate(List<AttrDef> attrs, Map<String, dynamic> v, {bool enforceRequired = false}) {
    final errors = <String, String>{};
    for (final a in attrs) {
      final x = v[a.key];
      final empty = x == null || (x is String && x.isEmpty) || (x is List && x.isEmpty);
      if (empty) {
        if (enforceRequired && a.required) errors[a.key] = 'Required';
        continue;
      }
      final r = a.validation;
      num? n(String k) => r[k] as num?;
      switch (a.type) {
        case 'NUMBER':
          if (x is! num) {
            errors[a.key] = 'Enter a number';
          } else if (n('min') != null && x < n('min')!) {
            errors[a.key] = 'At least ${n('min')}';
          } else if (n('max') != null && x > n('max')!) {
            errors[a.key] = 'At most ${n('max')}';
          } else if (r['integer'] == true && x % 1 != 0) {
            errors[a.key] = 'Whole number';
          }
        case 'RANGE':
          final m = x as Map;
          if (m['min'] is! num || m['max'] is! num) {
            errors[a.key] = 'Enter both values';
          } else if ((m['min'] as num) > (m['max'] as num)) {
            errors[a.key] = 'Min must not exceed max';
          }
        case 'TEXT' || 'URL':
          final s = '$x';
          if (n('min_length') != null && s.length < n('min_length')!) errors[a.key] = 'At least ${n('min_length')} characters';
          if (n('max_length') != null && s.length > n('max_length')!) errors[a.key] = 'At most ${n('max_length')} characters';
          if (a.type == 'URL' && !s.startsWith('https://')) errors[a.key] = 'Must start with https://';
          if (r['pattern'] is String && !RegExp(r['pattern'] as String).hasMatch(s)) errors[a.key] = 'Invalid format';
        case 'MULTISELECT':
          if (n('max_items') != null && (x as List).length > n('max_items')!) errors[a.key] = 'Choose at most ${n('max_items')}';
        case 'TIME':
          if (!RegExp(r'^([01]\d|2[0-3]):[0-5]\d$').hasMatch('$x')) errors[a.key] = 'HH:MM';
      }
    }
    return errors;
  }

  @override
  State<DynamicForm> createState() => _DynamicFormState();
}

class _DynamicFormState extends State<DynamicForm> {
  void _set(String key, Object? v) {
    setState(() => v == null ? widget.values.remove(key) : widget.values[key] = v);
    widget.onChanged();
  }

  @override
  Widget build(BuildContext context) {
    if (widget.attributes.isEmpty) return const Text('No extra details for this category.');
    final errors = DynamicForm.validate(widget.attributes, widget.values);
    final groups = <String?, List<AttrDef>>{};
    for (final a in widget.attributes) {
      groups.putIfAbsent(a.group, () => []).add(a);
    }
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      for (final g in groups.entries) ...[
        if (g.key != null) SectionHeader(g.key!, padding: const EdgeInsets.only(top: Space.md, bottom: Space.xs)),
        for (final a in g.value) Padding(padding: const EdgeInsets.symmetric(vertical: 6), child: _field(a, errors[a.key])),
      ],
    ]);
  }

  String _label(AttrDef a) => '${a.label}${a.unit != null ? ' (${a.unit})' : ''}${a.required ? ' *' : ''}';

  Widget _field(AttrDef a, String? error) {
    final v = widget.values[a.key];
    switch (a.type) {
      case 'BOOLEAN':
        return SwitchListTile(contentPadding: EdgeInsets.zero, title: Text(_label(a)), value: v == true, onChanged: (x) => _set(a.key, x));
      case 'SELECT':
        return DropdownButtonFormField<String>(
          initialValue: a.options.any((o) => o.$1 == v) ? v as String : null,
          decoration: InputDecoration(labelText: _label(a), errorText: error),
          items: [for (final o in a.options) DropdownMenuItem(value: o.$1, child: Text(o.$2))],
          onChanged: (x) => _set(a.key, x),
        );
      case 'MULTISELECT':
        final sel = [for (final x in (v as List? ?? const [])) '$x'];
        return InputDecorator(
          decoration: InputDecoration(labelText: _label(a), errorText: error, border: InputBorder.none),
          child: Wrap(spacing: 6, runSpacing: 6, children: [
            for (final o in a.options)
              FilterChip(
                label: Text(o.$2),
                selected: sel.contains(o.$1),
                onSelected: (on) => _set(a.key, on ? [...sel, o.$1] : sel.where((s) => s != o.$1).toList()),
              ),
          ]),
        );
      case 'NUMBER':
        return _TextField(
          initial: v == null ? '' : '$v',
          label: _label(a),
          error: error,
          keyboard: const TextInputType.numberWithOptions(decimal: true),
          onChanged: (s) => _set(a.key, s.isEmpty ? null : (num.tryParse(s) ?? s)),
        );
      case 'RANGE':
        final m = (v as Map?) ?? const {};
        void setPart(String part, String s) {
          final next = {...m, part: s.isEmpty ? null : num.tryParse(s)}..removeWhere((_, x) => x == null);
          _set(a.key, next.isEmpty ? null : next);
        }
        return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(_label(a)),
          Row(children: [
            Expanded(child: _TextField(initial: m['min']?.toString() ?? '', label: 'Min', keyboard: TextInputType.number, onChanged: (s) => setPart('min', s))),
            const SizedBox(width: 8),
            Expanded(child: _TextField(initial: m['max']?.toString() ?? '', label: 'Max', keyboard: TextInputType.number, onChanged: (s) => setPart('max', s))),
          ]),
          if (error != null) Text(error, style: TextStyle(color: Theme.of(context).colorScheme.error, fontSize: 12)),
        ]);
      case 'TIME':
        return ListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(_label(a)),
          subtitle: Text(v == null ? 'Not set' : '$v'),
          trailing: const Icon(Icons.schedule),
          onTap: () async {
            final parts = '${v ?? '09:00'}'.split(':');
            final t = await showTimePicker(context: context, initialTime: TimeOfDay(hour: int.parse(parts[0]), minute: int.parse(parts[1])));
            if (t != null) _set(a.key, '${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}');
          },
        );
      case 'DATE':
        return ListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(_label(a)),
          subtitle: Text(v == null ? 'Not set' : '$v'),
          trailing: const Icon(Icons.event),
          onTap: () async {
            final d = await showDatePicker(context: context, initialDate: DateTime.tryParse('${v ?? ''}') ?? DateTime.now(), firstDate: DateTime(1990), lastDate: DateTime(2100));
            if (d != null) _set(a.key, ymd(d));
          },
        );
      default: // TEXT, URL
        return _TextField(
          initial: v == null ? '' : '$v',
          label: _label(a),
          error: error,
          keyboard: a.type == 'URL' ? TextInputType.url : TextInputType.text,
          maxLength: (a.validation['max_length'] as num?)?.toInt(),
          onChanged: (s) => _set(a.key, s.isEmpty ? null : s),
        );
    }
  }
}

/// Text field that owns its controller so rebuilds don't reset the cursor.
class _TextField extends StatefulWidget {
  const _TextField({required this.initial, required this.label, required this.onChanged, this.error, this.keyboard, this.maxLength});
  final String initial, label;
  final String? error;
  final TextInputType? keyboard;
  final int? maxLength;
  final ValueChanged<String> onChanged;
  @override
  State<_TextField> createState() => _TextFieldState();
}

class _TextFieldState extends State<_TextField> {
  late final _c = TextEditingController(text: widget.initial);
  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => TextField(
        controller: _c,
        keyboardType: widget.keyboard,
        maxLength: widget.maxLength,
        inputFormatters: widget.keyboard == TextInputType.number ? [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]'))] : null,
        decoration: InputDecoration(labelText: widget.label, errorText: widget.error),
        onChanged: widget.onChanged,
      );
}
