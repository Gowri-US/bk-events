import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/format.dart';
import '../../core/providers.dart';
import '../../core/widgets/common.dart';
import 'business_repository.dart';
import 'onboarding_screen.dart';

/// Shown after sign-in until a business is chosen. One business → auto-select; none → complete business details.
class BusinessPickerScreen extends ConsumerWidget {
  const BusinessPickerScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final businesses = ref.watch(businessesProvider);
    ref.listen(businessesProvider, (_, next) {
      final list = next.value;
      if (list != null && list.length == 1) ref.read(sessionProvider.notifier).selectVendor(list.first.id);
    });
    return Scaffold(
      appBar: AppBar(
        title: Text(businesses.value?.isEmpty == true ? 'Business details' : 'Your business'),
        actions: [IconButton(tooltip: 'Sign out', icon: const Icon(Icons.logout), onPressed: () => ref.read(sessionProvider.notifier).signOut())],
      ),
      body: AsyncView(
        value: businesses,
        onRetry: () => ref.invalidate(businessesProvider),
        builder: (list) => list.isEmpty
            ? const BusinessDetailsForm()
            : ListView(padding: const EdgeInsets.fromLTRB(Space.md, Space.xs, Space.md, Space.xl), children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(Space.xxs, 0, Space.xxs, Space.md),
                  child: Text('Choose the business to manage', style: context.text.headlineSmall),
                ),
                for (final (i, b) in list.indexed)
                  Reveal(
                    index: i,
                    child: Padding(
                      padding: const EdgeInsets.only(bottom: Space.sm),
                      child: TapCard(
                        onTap: () => ref.read(sessionProvider.notifier).selectVendor(b.id),
                        child: Row(children: [
                          InitialsAvatar(name: b.name, size: 48),
                          const SizedBox(width: Space.sm),
                          Expanded(
                            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                              Text(b.name, style: context.text.titleSmall),
                              const SizedBox(height: 2),
                              Text(humanize(b.role), style: context.text.bodySmall),
                            ]),
                          ),
                          StatusChip(b.status),
                        ]),
                      ),
                    ),
                  ),
                const SizedBox(height: Space.sm),
                PressScale(
                  child: OutlinedButton.icon(
                    icon: const Icon(Icons.add_business_outlined),
                    label: const Text('Register another business'),
                    onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
                      builder: (_) => Scaffold(appBar: AppBar(title: const Text('New business')), body: const RegisterBusinessForm()),
                    )),
                  ),
                ),
              ]),
      ),
    );
  }
}

/// B1 step 1: business basics. KYC documents, bank and service areas follow in the verification flow.
class RegisterBusinessForm extends ConsumerStatefulWidget {
  const RegisterBusinessForm({super.key});
  @override
  ConsumerState<RegisterBusinessForm> createState() => _RegisterBusinessFormState();
}

class _RegisterBusinessFormState extends ConsumerState<RegisterBusinessForm> {
  final _name = TextEditingController();
  String _legal = 'PROPRIETORSHIP';
  final _cats = <String>{};
  bool _busy = false;

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    setState(() => _busy = true);
    final nav = Navigator.of(context);
    final ok = await runAction(context, () async {
      final id = await registerBusiness(ref, name: _name.text, legalType: _legal, categoryIds: _cats.toList());
      await ref.read(sessionProvider.notifier).selectVendor(id);
    }, success: 'Business registered');
    if (mounted) setState(() => _busy = false);
    if (ok && nav.canPop()) nav.pop();
  }

  @override
  Widget build(BuildContext context) {
    final cats = ref.watch(categoriesProvider);
    final valid = _name.text.trim().length >= 2 && _cats.isNotEmpty;
    return ListView(padding: const EdgeInsets.fromLTRB(Space.gutter, Space.xs, Space.gutter, Space.xl), children: [
      Text('Register your business', style: context.text.headlineSmall),
      const SizedBox(height: 4),
      Text('Start with the basics. You can add documents, bank details and listings next.', style: context.text.bodyMedium?.copyWith(color: context.tokens.muted)),
      const SizedBox(height: 16),
      TextField(controller: _name, maxLength: 150, decoration: const InputDecoration(labelText: 'Business name'), onChanged: (_) => setState(() {})),
      const SizedBox(height: 8),
      DropdownButtonFormField<String>(
        initialValue: _legal,
        decoration: const InputDecoration(labelText: 'Business type'),
        items: [for (final l in legalTypes) DropdownMenuItem(value: l, child: Text(humanize(l)))],
        onChanged: (v) => setState(() => _legal = v ?? _legal),
      ),
      const SizedBox(height: 16),
      const SectionHeader('What do you offer?', padding: EdgeInsets.only(bottom: Space.xs)),
      AsyncView(
        value: cats,
        onRetry: () => ref.invalidate(categoriesProvider),
        skeleton: SkeletonKind.compact,
        builder: (list) => Card(child: Column(children: [
          for (final c in list) ...[
            CheckboxListTile(
              contentPadding: const EdgeInsets.symmetric(horizontal: Space.sm),
              title: Text(c.name),
              value: _cats.contains(c.id),
              onChanged: (v) => setState(() => v == true ? _cats.add(c.id) : _cats.remove(c.id)),
            ),
            for (final s in c.children)
              CheckboxListTile(
                contentPadding: const EdgeInsets.only(left: Space.xl + Space.sm, right: Space.sm),
                dense: true,
                title: Text(s.name),
                value: _cats.contains(s.id),
                onChanged: (v) => setState(() => v == true ? _cats.add(s.id) : _cats.remove(s.id)),
              ),
          ],
        ])),
      ),
      const SizedBox(height: Space.lg),
      PrimaryButton(busy: _busy, onPressed: valid && !_busy && _cats.length <= 10 ? _submit : null, label: _busy ? 'Registering…' : 'Register'),
      Collapse(show: _cats.length > 10, child: Padding(padding: const EdgeInsets.only(top: Space.xs), child: Text('Choose at most 10 categories.', style: TextStyle(color: context.colors.error)))),
    ]);
  }
}
