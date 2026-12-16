import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/api/media_upload.dart';
import '../../core/catalog.dart';
import '../../core/format.dart';
import '../../core/providers.dart';
import '../../core/widgets/common.dart';
import 'profile_repository.dart';

/// C20: account hub.
class ProfileScreen extends ConsumerStatefulWidget {
  const ProfileScreen({super.key});
  @override
  ConsumerState<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends ConsumerState<ProfileScreen> {
  double? _upload;

  Future<void> _changeAvatar() async {
    PickedFile? f;
    if (!await runAction(context, () async => f = await pickFile(imagesOnly: true)) || f == null || !mounted) return;
    setState(() => _upload = 0);
    final ok = await runAction(context, () async {
      final api = ref.read(apiProvider);
      final m = await uploadMedia(api, MediaPurpose.avatar, f!, onProgress: (p) => mounted ? setState(() => _upload = p) : null);
      if (m.url == null) throw Exception('Upload finished but the photo URL is not available yet. Try again.');
      await ref.read(profileRepositoryProvider).update(avatarUrl: m.url);
    }, success: 'Photo updated');
    if (!mounted) return;
    setState(() => _upload = null);
    if (ok) ref.invalidate(meProvider);
  }

  Future<void> _signOut() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('Log out?'),
        actions: [TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Stay')), FilledButton(onPressed: () => Navigator.pop(c, true), child: const Text('Log out'))],
      ),
    );
    if (ok == true) await ref.read(sessionProvider.notifier).signOut();
  }

  @override
  Widget build(BuildContext context) {
    final me = ref.watch(meProvider);
    final tk = context.tokens;
    final t = context.text;
    return Scaffold(
      appBar: AppBar(title: const Text('Profile')),
      body: RefreshIndicator(
        onRefresh: () async => ref.refresh(meProvider.future),
        child: ListView(padding: const EdgeInsets.fromLTRB(Space.gutter, Space.xs, Space.gutter, Space.xxl), children: [
          AsyncView(
            value: me,
            onRetry: () => ref.invalidate(meProvider),
            loading: const Skeleton(height: 120, radius: Radii.hero),
            builder: (m) => HeroPanel(
              padding: const EdgeInsets.all(Space.lg),
              child: Row(children: [
                Semantics(
                  button: true,
                  label: 'Change profile photo',
                  child: InkWell(
                    customBorder: const CircleBorder(),
                    onTap: _upload == null ? _changeAvatar : null,
                    child: Stack(alignment: Alignment.center, children: [
                      Container(
                        padding: const EdgeInsets.all(3),
                        decoration: BoxDecoration(shape: BoxShape.circle, color: Colors.white.withValues(alpha: .22)),
                        child: CircleAvatar(
                          radius: 34,
                          backgroundColor: Colors.white,
                          backgroundImage: m.avatarUrl != null ? NetworkImage(m.avatarUrl!) : null,
                          child: m.avatarUrl == null
                              ? Text((m.fullName ?? '?').trim().isEmpty ? '?' : m.fullName!.trim()[0].toUpperCase(), style: TextStyle(fontSize: 28, fontWeight: FontWeight.w800, color: tk.heroStart))
                              : null,
                        ),
                      ),
                      if (_upload != null)
                        SizedBox.square(
                          dimension: 76,
                          child: TweenAnimationBuilder<double>(
                            tween: Tween(end: _upload == 0 ? .02 : _upload!),
                            duration: Motion.of(context, Motion.medium),
                            builder: (_, v, _) => CircularProgressIndicator(value: v, strokeWidth: 3, color: Palette.marigoldLight, backgroundColor: Colors.white24),
                          ),
                        ),
                      Positioned(
                        right: 0,
                        bottom: 0,
                        child: CircleAvatar(radius: 13, backgroundColor: Colors.white, child: Icon(Icons.camera_alt_rounded, size: 14, color: tk.heroStart)),
                      ),
                    ]),
                  ),
                ),
                const SizedBox(width: Space.md),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(m.fullName?.isNotEmpty == true ? m.fullName! : 'Add your name', maxLines: 2, overflow: TextOverflow.ellipsis, style: t.titleLarge?.copyWith(color: tk.onHero)),
                    if (m.phone != null) Text(m.phone!, style: t.bodyMedium?.copyWith(color: tk.onHero.withValues(alpha: .8), fontFeatures: tabular)),
                    if (m.email != null) Text(m.email!, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.bodyMedium?.copyWith(color: tk.onHero.withValues(alpha: .8))),
                  ]),
                ),
                IconButton(tooltip: 'Edit profile', color: Colors.white, icon: const Icon(Icons.edit_outlined), onPressed: () => context.push('/profile/edit')),
              ]),
            ),
          ),
          Reveal(
            index: 1,
            child: GroupedList(title: 'Your planning', children: [
              _tile(Icons.favorite_border_rounded, 'Saved services', () => context.push('/favourites'), tone: Tone.celebrate),
              _tile(Icons.request_quote_outlined, 'My quote requests', () => context.push('/rfqs')),
              _tile(Icons.chat_bubble_outline_rounded, 'Messages', () => context.push('/chats')),
              _tile(Icons.notifications_none_rounded, 'Notifications', () => context.push('/notifications')),
            ]),
          ),
          Reveal(
            index: 2,
            child: GroupedList(title: 'Settings', children: [
              _tile(Icons.location_on_outlined, 'Saved addresses', () => context.push('/profile/addresses'), tone: Tone.neutral),
              _tile(Icons.tune_rounded, 'Notification settings', () => context.push('/profile/notification-settings'), tone: Tone.neutral),
              _tile(Icons.support_agent_rounded, 'Help & support', () => context.push('/support'), tone: Tone.info),
            ]),
          ),
          Reveal(
            index: 3,
            child: GroupedList(title: 'Account', children: [
              _tile(Icons.logout_rounded, 'Log out', _signOut, tone: Tone.neutral),
              _tile(Icons.delete_outline_rounded, 'Delete account', () => context.push('/profile/delete'), tone: Tone.danger, danger: true),
            ]),
          ),
        ]),
      ),
    );
  }

  Widget _tile(IconData icon, String title, VoidCallback onTap, {Tone tone = Tone.brand, bool danger = false}) => ListTile(
        leading: IconTile(icon, tone: tone),
        title: Text(title, style: danger ? TextStyle(color: context.tokens.danger) : null),
        trailing: Icon(Icons.chevron_right_rounded, color: context.tokens.muted),
        onTap: onTap,
      );
}

/// Edit name and default city.
class EditProfileScreen extends ConsumerStatefulWidget {
  const EditProfileScreen({super.key});
  @override
  ConsumerState<EditProfileScreen> createState() => _EditProfileScreenState();
}

class _EditProfileScreenState extends ConsumerState<EditProfileScreen> {
  final _form = GlobalKey<FormState>();
  late final _name = TextEditingController(text: ref.read(meProvider).value?.fullName ?? '');
  late String? _city = ref.read(meProvider).value?.defaultCityId;
  bool _busy = false;

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (!_form.currentState!.validate()) return;
    setState(() => _busy = true);
    final ok = await runAction(context, () => ref.read(profileRepositoryProvider).update(fullName: _name.text, cityId: _city), success: 'Profile saved');
    if (!mounted) return;
    setState(() => _busy = false);
    if (ok) {
      ref.invalidate(meProvider);
      if (_city != null) await ref.read(selectedCityProvider.notifier).select(_city!);
      if (mounted) context.pop();
    }
  }

  @override
  Widget build(BuildContext context) {
    final cities = ref.watch(citiesProvider).value ?? const <City>[];
    return Scaffold(
      appBar: AppBar(title: const Text('Edit profile')),
      body: Form(
        key: _form,
        child: ListView(padding: const EdgeInsets.all(Space.gutter), children: [
          TextFormField(
            controller: _name,
            textCapitalization: TextCapitalization.words,
            maxLength: 80,
            decoration: const InputDecoration(labelText: 'Full name', prefixIcon: Icon(Icons.person_outline_rounded)),
            validator: (v) => (v ?? '').trim().length < 2 ? 'Enter your name' : null,
          ),
          const SizedBox(height: 12),
          DropdownButtonFormField<String>(
            initialValue: cities.any((c) => c.id == _city) ? _city : null,
            decoration: const InputDecoration(labelText: 'Home city', prefixIcon: Icon(Icons.place_outlined)),
            items: [for (final c in cities) DropdownMenuItem(value: c.id, child: Text(c.name))],
            onChanged: (v) => setState(() => _city = v),
          ),
          const SizedBox(height: 24),
          PrimaryButton(onPressed: _busy ? null : _save, busy: _busy, label: _busy ? 'Saving…' : 'Save'),
        ]),
      ),
    );
  }
}

/// Saved addresses CRUD (/me/addresses).
class AddressesScreen extends ConsumerWidget {
  const AddressesScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final v = ref.watch(addressesProvider);
    final cities = {for (final c in ref.watch(citiesProvider).value ?? const <City>[]) c.id: c.name};
    return Scaffold(
      appBar: AppBar(title: const Text('Saved addresses')),
      floatingActionButton: PressScale(child: FloatingActionButton.extended(onPressed: () => showAddressSheet(context, ref), icon: const Icon(Icons.add_rounded), label: const Text('Add address'))),
      body: AsyncView(
        value: v,
        onRetry: () => ref.invalidate(addressesProvider),
        skeleton: SkeletonKind.list,
        builder: (list) => list.isEmpty
            ? const EmptyState(icon: Icons.location_off_outlined, title: 'No saved addresses', message: 'Add your home or venue address to fill bookings faster.')
            : ListView.separated(
                padding: const EdgeInsets.fromLTRB(Space.gutter, Space.sm, Space.gutter, 96),
                itemCount: list.length,
                separatorBuilder: (_, _) => const SizedBox(height: Space.xs),
                itemBuilder: (_, i) {
                  final a = list[i];
                  return Reveal(
                    index: i,
                    child: Card(
                    child: ListTile(
                      leading: IconTile(a.isDefault ? Icons.home_rounded : Icons.place_outlined, tone: a.isDefault ? Tone.brand : Tone.neutral),
                      title: Row(children: [
                        Flexible(child: Text(a.label?.isNotEmpty == true ? a.label! : 'Address', overflow: TextOverflow.ellipsis)),
                        if (a.isDefault) const Padding(padding: EdgeInsets.only(left: Space.xs), child: StatusChip('ACTIVE', label: 'Default')),
                      ]),
                      subtitle: Text('${a.oneLine}\n${cities[a.cityId] ?? ''}'),
                      isThreeLine: true,
                      trailing: PopupMenuButton<String>(
                        tooltip: 'Address actions',
                        itemBuilder: (_) => [
                          const PopupMenuItem(value: 'edit', child: Text('Edit')),
                          if (!a.isDefault) const PopupMenuItem(value: 'default', child: Text('Make default')),
                          const PopupMenuItem(value: 'delete', child: Text('Delete')),
                        ],
                        onSelected: (act) async {
                          final repo = ref.read(profileRepositoryProvider);
                          final ok = switch (act) {
                            'edit' => showAddressSheet(context, ref, existing: a),
                            'default' => runAction(context, () => repo.saveAddress(a.id, {'is_default': true})),
                            _ => runAction(context, () => repo.deleteAddress(a.id), success: 'Address deleted'),
                          };
                          if (!await ok) return;
                          ref.invalidate(addressesProvider);
                        },
                      ),
                    ),
                    ),
                  );
                },
              ),
      ),
    );
  }
}

Future<bool> showAddressSheet(BuildContext context, WidgetRef ref, {Address? existing}) async {
  final saved = await showModalBottomSheet<bool>(
    context: context,
    isScrollControlled: true,
    builder: (_) => Padding(padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom), child: _AddressForm(existing: existing)),
  );
  if (saved == true) ref.invalidate(addressesProvider);
  return saved == true;
}

class _AddressForm extends ConsumerStatefulWidget {
  const _AddressForm({this.existing});
  final Address? existing;
  @override
  ConsumerState<_AddressForm> createState() => _AddressFormState();
}

class _AddressFormState extends ConsumerState<_AddressForm> {
  final _form = GlobalKey<FormState>();
  late final _label = TextEditingController(text: widget.existing?.label ?? '');
  late final _line1 = TextEditingController(text: widget.existing?.line1 ?? '');
  late final _line2 = TextEditingController(text: widget.existing?.line2 ?? '');
  late final _pin = TextEditingController(text: widget.existing?.postalCode ?? '');
  late String? _city = widget.existing?.cityId ?? ref.read(selectedCityProvider);
  late bool _default = widget.existing?.isDefault ?? false;
  bool _busy = false;

  @override
  void dispose() {
    for (final c in [_label, _line1, _line2, _pin]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _save() async {
    if (!_form.currentState!.validate()) return;
    setState(() => _busy = true);
    final body = {
      'label': _label.text.trim(),
      'line1': _line1.text.trim(),
      'line2': _line2.text.trim(),
      'city_id': _city,
      if (_pin.text.trim().isNotEmpty) 'postal_code': _pin.text.trim(),
      'is_default': _default,
    };
    final ok = await runAction(context, () => ref.read(profileRepositoryProvider).saveAddress(widget.existing?.id, body), success: 'Address saved');
    if (!mounted) return;
    setState(() => _busy = false);
    if (ok) Navigator.pop(context, true);
  }

  @override
  Widget build(BuildContext context) {
    final cities = ref.watch(citiesProvider).value ?? const <City>[];
    return SafeArea(
      child: Form(
        key: _form,
        child: ListView(shrinkWrap: true, padding: const EdgeInsets.fromLTRB(Space.xl, 0, Space.xl, Space.md), children: [
          Text(widget.existing == null ? 'New address' : 'Edit address', style: Theme.of(context).textTheme.titleLarge),
          const SizedBox(height: 12),
          TextFormField(controller: _label, maxLength: 30, decoration: const InputDecoration(labelText: 'Label (Home, Office, Venue…)')),
          TextFormField(controller: _line1, maxLength: 200, decoration: const InputDecoration(labelText: 'House / building, street'), validator: (v) => (v ?? '').trim().isEmpty ? 'Required' : null),
          TextFormField(controller: _line2, maxLength: 200, decoration: const InputDecoration(labelText: 'Area, landmark (optional)')),
          DropdownButtonFormField<String>(
            initialValue: cities.any((c) => c.id == _city) ? _city : null,
            decoration: const InputDecoration(labelText: 'City'),
            items: [for (final c in cities) DropdownMenuItem(value: c.id, child: Text(c.name))],
            validator: (v) => v == null ? 'Choose a city' : null,
            onChanged: (v) => setState(() => _city = v),
          ),
          const SizedBox(height: 12),
          TextFormField(
            controller: _pin,
            keyboardType: TextInputType.number,
            maxLength: 6,
            decoration: const InputDecoration(labelText: 'PIN code'),
            validator: (v) => (v ?? '').isEmpty || RegExp(r'^\d{6}$').hasMatch(v!) ? null : 'Enter a 6-digit PIN code',
          ),
          SwitchListTile(contentPadding: EdgeInsets.zero, title: const Text('Use as default'), value: _default, onChanged: (v) => setState(() => _default = v)),
          const SizedBox(height: Space.xs),
          PrimaryButton(onPressed: _busy ? null : _save, busy: _busy, label: _busy ? 'Saving…' : 'Save address'),
        ]),
      ),
    );
  }
}

/// Per-channel/topic opt-in (/me/notification-preferences). Booking and payment push are locked on.
class NotificationSettingsScreen extends ConsumerStatefulWidget {
  const NotificationSettingsScreen({super.key});
  @override
  ConsumerState<NotificationSettingsScreen> createState() => _NotificationSettingsScreenState();
}

class _NotificationSettingsScreenState extends ConsumerState<NotificationSettingsScreen> {
  List<NotifPref>? _items;
  bool _saving = false;

  Future<void> _toggle(NotifPref p, bool v) async {
    final before = _items!;
    final next = [for (final x in before) x.channel == p.channel && x.topic == p.topic ? NotifPref(x.channel, x.topic, v, x.locked) : x];
    setState(() => (_items = next, _saving = true));
    List<NotifPref>? saved;
    final ok = await runAction(context, () async => saved = await ref.read(profileRepositoryProvider).setPrefs([next.firstWhere((x) => x.channel == p.channel && x.topic == p.topic)]));
    if (!mounted) return;
    setState(() => (_items = ok ? saved : before, _saving = false));
  }

  @override
  Widget build(BuildContext context) {
    final v = ref.watch(notifPrefsProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Notification settings'), bottom: PreferredSize(preferredSize: const Size.fromHeight(2), child: AnimatedOpacity(opacity: _saving ? 1 : 0, duration: Motion.of(context, Motion.short), child: const LinearProgressIndicator(minHeight: 2)))),
      body: AsyncView(
        value: v,
        onRetry: () => ref.invalidate(notifPrefsProvider),
        skeleton: SkeletonKind.list,
        builder: (initial) {
          final items = _items ??= initial;
          final channels = <String>{for (final p in items) p.channel};
          return ListView(padding: const EdgeInsets.fromLTRB(Space.gutter, 0, Space.gutter, Space.xl), children: [
            for (final (i, ch) in channels.indexed)
              Reveal(
                index: i,
                child: GroupedList(
                  indent: Space.md,
                  title: ch == 'WHATSAPP' ? 'WhatsApp' : humanize(ch),
                  children: [
                    for (final p in items.where((x) => x.channel == ch))
                      SwitchListTile(
                        title: Text(humanize(p.topic)),
                        secondary: p.locked ? Icon(Icons.lock_outline_rounded, size: 18, color: context.tokens.muted) : null,
                        subtitle: p.locked ? const Text('Always on so you never miss booking or payment updates') : null,
                        value: p.enabled,
                        onChanged: p.locked || _saving ? null : (v) => _toggle(p, v),
                      ),
                  ],
                ),
              ),
          ]);
        },
      ),
    );
  }
}

/// Account deletion: OTP for phone accounts, typed DELETE otherwise. Server refuses while bookings are active.
class DeleteAccountScreen extends ConsumerStatefulWidget {
  const DeleteAccountScreen({super.key});
  @override
  ConsumerState<DeleteAccountScreen> createState() => _DeleteAccountScreenState();
}

class _DeleteAccountScreenState extends ConsumerState<DeleteAccountScreen> {
  final _code = TextEditingController();
  final _reason = TextEditingController();
  bool _otpSent = false, _busy = false;

  @override
  void dispose() {
    _code.dispose();
    _reason.dispose();
    super.dispose();
  }

  Future<void> _go(bool hasPhone) async {
    final repo = ref.read(profileRepositoryProvider);
    setState(() => _busy = true);
    if (hasPhone && !_otpSent) {
      final ok = await runAction(context, repo.requestDeleteOtp, success: 'Code sent to your phone');
      if (mounted) setState(() => (_otpSent = ok, _busy = false));
      return;
    }
    final ok = await runAction(context, () => repo.deleteAccount(code: hasPhone ? _code.text.trim() : null, confirm: hasPhone ? null : _code.text.trim(), reason: _reason.text.trim().isEmpty ? null : _reason.text.trim()));
    if (!mounted) return;
    setState(() => _busy = false);
    if (ok) ref.read(sessionProvider.notifier).signedOutRemotely();
  }

  @override
  Widget build(BuildContext context) {
    final me = ref.watch(meProvider).value;
    final hasPhone = me?.phone != null;
    return Scaffold(
      appBar: AppBar(title: const Text('Delete account')),
      body: ListView(padding: const EdgeInsets.all(Space.gutter), children: [
        const InfoBanner(
          icon: Icons.warning_amber_rounded,
          tone: Tone.danger,
          title: 'This cannot be undone',
          text: 'This permanently closes your BK Events account. Saved services, addresses and messages are removed. Past invoices are kept as required by law. You cannot delete while a booking is active.',
        ),
        const SizedBox(height: Space.lg),
        TextField(controller: _reason, maxLength: 500, decoration: const InputDecoration(labelText: 'Why are you leaving? (optional)')),
        Collapse(
          show: !hasPhone || _otpSent,
          child: TextField(
            controller: _code,
            keyboardType: hasPhone ? TextInputType.number : TextInputType.text,
            maxLength: hasPhone ? 6 : 6,
            decoration: InputDecoration(labelText: hasPhone ? '6-digit code sent to ${me?.phone}' : 'Type DELETE to confirm'),
          ),
        ),
        const SizedBox(height: Space.md),
        PrimaryButton(
          style: FilledButton.styleFrom(backgroundColor: context.tokens.danger, foregroundColor: Colors.white),
          busy: _busy,
          onPressed: _busy || me == null ? null : () => _go(hasPhone),
          label: hasPhone && !_otpSent ? 'Send verification code' : 'Delete my account',
        ),
      ]),
    );
  }
}
