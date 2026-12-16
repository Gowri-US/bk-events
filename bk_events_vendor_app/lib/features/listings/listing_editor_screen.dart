import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api/api_exception.dart';
import '../../core/api/media_upload.dart';
import '../../core/format.dart';
import '../../core/providers.dart';
import '../../core/widgets/common.dart';
import '../profile/profile_repository.dart';
import 'dynamic_form.dart';
import 'listing_repository.dart';

/// V10: listing editor. Each tab saves on its own; "Publish" shows what is still missing before review.
class ListingEditorScreen extends ConsumerWidget {
  const ListingEditorScreen({super.key, required this.id});
  final String id;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = ref.watch(listingProvider(id));
    return DefaultTabController(
      length: 6,
      child: Scaffold(
        appBar: AppBar(
          title: Text(s.value == null ? 'Listing' : l10n(s.value!['title'])),
          actions: [if (s.value != null) Padding(padding: const EdgeInsets.only(right: 12), child: Center(child: StatusChip(s.value!['status'] as String?)))],
          bottom: const TabBar(isScrollable: true, tabAlignment: TabAlignment.start, padding: EdgeInsets.fromLTRB(Space.sm, 0, Space.sm, Space.xs), tabs: [
            Tab(text: 'Basics'),
            Tab(text: 'Details'),
            Tab(text: 'Photos'),
            Tab(text: 'Packages'),
            Tab(text: 'Availability'),
            Tab(text: 'Publish'),
          ]),
        ),
        body: AsyncView(
          value: s,
          skeleton: SkeletonKind.detail,
          onRetry: () => ref.invalidate(listingProvider(id)),
          builder: (data) => TabBarView(children: [
            _BasicsTab(s: data),
            _DetailsTab(s: data),
            _PhotosTab(s: data),
            _PackagesTab(s: data),
            _AvailabilityTab(s: data),
            _PublishTab(s: data),
          ]),
        ),
      ),
    );
  }
}

void _refresh(WidgetRef ref, String id) {
  ref.invalidate(listingProvider(id));
  ref.invalidate(readinessProvider(id));
  ref.invalidate(listingsProvider);
}

String _cat(Map<String, dynamic> s) => (s['category'] as Map)['id'] as String;
String _model(Map<String, dynamic> s) => (s['category'] as Map)['booking_model'] as String;

// ── Basics ──
class _BasicsTab extends ConsumerStatefulWidget {
  const _BasicsTab({required this.s});
  final Map<String, dynamic> s;
  @override
  ConsumerState<_BasicsTab> createState() => _BasicsTabState();
}

class _BasicsTabState extends ConsumerState<_BasicsTab> with AutomaticKeepAliveClientMixin {
  late final s = widget.s;
  late final _titleEn = TextEditingController(text: (s['title'] as Map?)?['en'] as String? ?? '');
  late final _titleMl = TextEditingController(text: (s['title'] as Map?)?['ml'] as String? ?? '');
  late final _descEn = TextEditingController(text: (s['description'] as Map?)?['en'] as String? ?? '');
  late final _descMl = TextEditingController(text: (s['description'] as Map?)?['ml'] as String? ?? '');
  late final _line1 = TextEditingController(text: '${(s['address'] as Map?)?['line1'] ?? ''}');
  late final _lat = TextEditingController(text: (s['lat'] as num?)?.toStringAsFixed(6) ?? '');
  late final _lng = TextEditingController(text: (s['lng'] as num?)?.toStringAsFixed(6) ?? '');
  late final _radius = TextEditingController(text: '${s['service_radius_km'] ?? ''}');
  late final _minG = TextEditingController(text: '${s['min_guests'] ?? ''}');
  late final _maxG = TextEditingController(text: '${s['max_guests'] ?? ''}');
  late final _advance = TextEditingController(text: '${s['advance_pct'] ?? 25}');
  late final _balanceDays = TextEditingController(text: '${s['balance_due_days'] ?? 7}');
  late final _lead = TextEditingController(text: '${s['min_lead_days'] ?? 1}');
  late final _maxAdv = TextEditingController(text: '${s['max_advance_days'] ?? 365}');
  late String? _city = s['city_id'] as String?;
  late String? _policy = (s['cancellation_policy'] as Map?)?['id'] as String?;
  late bool _instant = s['instant_book'] as bool? ?? false;
  late bool _offline = s['allow_offline_balance'] as bool? ?? true;
  bool _busy = false;

  @override
  bool get wantKeepAlive => true;

  @override
  void dispose() {
    for (final c in [_titleEn, _titleMl, _descEn, _descMl, _line1, _lat, _lng, _radius, _minG, _maxG, _advance, _balanceDays, _lead, _maxAdv]) {
      c.dispose();
    }
    super.dispose();
  }

  int? _int(TextEditingController c) => int.tryParse(c.text.trim());

  String? get _error {
    if (_titleEn.text.trim().length < 3) return 'Title is too short';
    if (_city == null) return 'Choose a city';
    final lat = double.tryParse(_lat.text), lng = double.tryParse(_lng.text);
    if ((_lat.text.isNotEmpty || _lng.text.isNotEmpty) && (lat == null || lng == null || lat.abs() > 90 || lng.abs() > 180)) return 'Check the coordinates';
    final adv = _int(_advance);
    if (adv == null || adv < 10 || adv > 50) return 'Advance must be 10–50%';
    final mn = _int(_minG), mx = _int(_maxG);
    if (mn != null && mx != null && mn > mx) return 'Min guests exceeds max';
    return null;
  }

  Future<void> _save() async {
    setState(() => _busy = true);
    Map<String, String>? i18n(TextEditingController en, TextEditingController ml) =>
        en.text.trim().isEmpty ? null : {'en': en.text.trim(), if (ml.text.trim().isNotEmpty) 'ml': ml.text.trim()};
    final lat = double.tryParse(_lat.text), lng = double.tryParse(_lng.text);
    await runAction(context, () async {
      await ref.read(listingRepositoryProvider).update(s['id'] as String, {
        'title': i18n(_titleEn, _titleMl),
        'description': i18n(_descEn, _descMl),
        'city_id': _city,
        'address': _line1.text.trim().isEmpty ? null : {...?(s['address'] as Map?)?.cast<String, dynamic>(), 'line1': _line1.text.trim()},
        if (lat != null && lng != null) 'lat': lat,
        if (lat != null && lng != null) 'lng': lng,
        'service_radius_km': _int(_radius),
        'min_guests': _int(_minG),
        'max_guests': _int(_maxG),
        'advance_pct': _int(_advance),
        if (_int(_balanceDays) != null) 'balance_due_days': _int(_balanceDays),
        if (_int(_lead) != null) 'min_lead_days': _int(_lead),
        if (_int(_maxAdv) != null) 'max_advance_days': _int(_maxAdv),
        'instant_book': _instant,
        'allow_offline_balance': _offline,
        'cancellation_policy_id': _policy,
      });
      _refresh(ref, s['id'] as String);
    }, success: 'Saved');
    if (mounted) setState(() => _busy = false);
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final cities = ref.watch(citiesProvider);
    final policies = ref.watch(policiesProvider);
    void ch(_) => setState(() {});
    final num = [FilteringTextInputFormatter.digitsOnly];
    Widget row(List<Widget> c) => Padding(padding: const EdgeInsets.only(bottom: 12), child: Row(children: [for (final (i, w) in c.indexed) ...[if (i > 0) const SizedBox(width: 8), Expanded(child: w)]]));
    return ListView(padding: const EdgeInsets.fromLTRB(Space.gutter, Space.md, Space.gutter, Space.xxl), children: [
      TextField(controller: _titleEn, maxLength: 150, decoration: const InputDecoration(labelText: 'Title (English)'), onChanged: ch),
      TextField(controller: _titleMl, maxLength: 150, decoration: const InputDecoration(labelText: 'Title (Malayalam, optional)')),
      TextField(controller: _descEn, maxLines: 5, maxLength: 5000, decoration: const InputDecoration(labelText: 'Description (English)')),
      TextField(controller: _descMl, maxLines: 3, maxLength: 5000, decoration: const InputDecoration(labelText: 'Description (Malayalam, optional)')),
      AsyncView(
        value: cities,
        builder: (list) => DropdownButtonFormField<String>(
          initialValue: list.any((c) => c.id == _city) ? _city : null,
          decoration: const InputDecoration(labelText: 'City'),
          items: [for (final c in list) DropdownMenuItem(value: c.id, child: Text(c.name))],
          onChanged: (v) => setState(() => _city = v),
        ),
      ),
      const SizedBox(height: 12),
      TextField(controller: _line1, decoration: const InputDecoration(labelText: 'Venue address (for halls; optional for services that travel)')),
      const SizedBox(height: 12),
      row([
        TextField(controller: _lat, keyboardType: const TextInputType.numberWithOptions(decimal: true, signed: true), decoration: const InputDecoration(labelText: 'Latitude'), onChanged: ch),
        TextField(controller: _lng, keyboardType: const TextInputType.numberWithOptions(decimal: true, signed: true), decoration: const InputDecoration(labelText: 'Longitude'), onChanged: ch),
      ]),
      row([
        TextField(controller: _radius, keyboardType: TextInputType.number, inputFormatters: num, decoration: const InputDecoration(labelText: 'Travel radius (km)')),
        TextField(controller: _minG, keyboardType: TextInputType.number, inputFormatters: num, decoration: const InputDecoration(labelText: 'Min guests'), onChanged: ch),
        TextField(controller: _maxG, keyboardType: TextInputType.number, inputFormatters: num, decoration: const InputDecoration(labelText: 'Max guests'), onChanged: ch),
      ]),
      const SectionHeader('Booking terms'),
      const SizedBox(height: 8),
      row([
        TextField(controller: _advance, keyboardType: TextInputType.number, inputFormatters: num, decoration: const InputDecoration(labelText: 'Advance % (10–50)'), onChanged: ch),
        TextField(controller: _balanceDays, keyboardType: TextInputType.number, inputFormatters: num, decoration: const InputDecoration(labelText: 'Balance due (days before)')),
      ]),
      row([
        TextField(controller: _lead, keyboardType: TextInputType.number, inputFormatters: num, decoration: const InputDecoration(labelText: 'Book at least (days ahead)')),
        TextField(controller: _maxAdv, keyboardType: TextInputType.number, inputFormatters: num, decoration: const InputDecoration(labelText: 'Book at most (days ahead)')),
      ]),
      SwitchListTile(contentPadding: EdgeInsets.zero, title: const Text('Instant booking'), subtitle: const Text('Customers book and pay without waiting for you to accept'), value: _instant, onChanged: (v) => setState(() => _instant = v)),
      SwitchListTile(contentPadding: EdgeInsets.zero, title: const Text('Accept balance offline'), subtitle: const Text('Customer may pay the balance to you directly'), value: _offline, onChanged: (v) => setState(() => _offline = v)),
      AsyncView(
        value: policies,
        builder: (list) => DropdownButtonFormField<String>(
          initialValue: list.any((p) => p.id == _policy) ? _policy : null,
          decoration: const InputDecoration(labelText: 'Cancellation policy'),
          items: [for (final p in list) DropdownMenuItem(value: p.id, child: Text(p.isTemplate ? '${p.name} (standard)' : p.name))],
          onChanged: (v) => setState(() => _policy = v),
        ),
      ),
      const SizedBox(height: 16),
      if (_error != null) Padding(padding: const EdgeInsets.only(bottom: 8), child: Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error))),
      PrimaryButton(busy: _busy, onPressed: _error == null && !_busy ? _save : null, label: _busy ? 'Saving…' : 'Save basics'),
    ]);
  }
}

// ── Details (category attributes) ──
class _DetailsTab extends ConsumerStatefulWidget {
  const _DetailsTab({required this.s});
  final Map<String, dynamic> s;
  @override
  ConsumerState<_DetailsTab> createState() => _DetailsTabState();
}

class _DetailsTabState extends ConsumerState<_DetailsTab> with AutomaticKeepAliveClientMixin {
  late final Map<String, dynamic> _values = {...?(widget.s['attributes'] as Map?)?.cast<String, dynamic>()};
  bool _dirty = false, _busy = false;

  @override
  bool get wantKeepAlive => true;

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final schema = ref.watch(schemaProvider(_cat(widget.s)));
    return AsyncView(
      value: schema,
      onRetry: () => ref.invalidate(schemaProvider(_cat(widget.s))),
      builder: (sch) {
        final attrs = sch.attrsFor('SERVICE');
        final errors = DynamicForm.validate(attrs, _values);
        return ListView(padding: const EdgeInsets.fromLTRB(Space.gutter, Space.md, Space.gutter, Space.xxl), children: [
          Text('${sch.name} details', style: context.text.titleLarge),
          const SizedBox(height: Space.sm),
          const Text('Customers filter and compare on these. Fields marked * are needed to publish.'),
          const SizedBox(height: 8),
          DynamicForm(attributes: attrs, values: _values, onChanged: () => setState(() => _dirty = true)),
          const SizedBox(height: 16),
          FilledButton(
            onPressed: !_dirty || errors.isNotEmpty || _busy
                ? null
                : () async {
                    setState(() => _busy = true);
                    final ok = await runAction(context, () async {
                      await ref.read(listingRepositoryProvider).update(widget.s['id'] as String, {'attributes': _values});
                      _refresh(ref, widget.s['id'] as String);
                    }, success: 'Saved');
                    if (mounted) {
                      setState(() {
                        _busy = false;
                        _dirty = !ok;
                      });
                    }
                  },
            child: Text(_busy ? 'Saving…' : 'Save details'),
          ),
        ]);
      },
    );
  }
}

// ── Photos ──
class _PhotosTab extends ConsumerStatefulWidget {
  const _PhotosTab({required this.s});
  final Map<String, dynamic> s;
  @override
  ConsumerState<_PhotosTab> createState() => _PhotosTabState();
}

class _PhotosTabState extends ConsumerState<_PhotosTab> {
  double? _progress;

  Future<void> _add() async {
    PickedFile? f;
    try {
      f = await pickFile(imagesOnly: true);
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(ApiException.from(e).message)));
      return;
    }
    if (f == null || !mounted) return;
    setState(() => _progress = 0);
    final api = ref.read(apiProvider);
    final file = f;
    await runAction(context, () async {
      final mediaId = await uploadMedia(api, MediaPurpose.serviceImage, file, onProgress: (p) => mounted ? setState(() => _progress = p) : null);
      await ref.read(listingRepositoryProvider).addImage(widget.s['id'] as String, mediaId);
      _refresh(ref, widget.s['id'] as String);
    }, success: 'Photo added');
    if (mounted) setState(() => _progress = null);
  }

  @override
  Widget build(BuildContext context) {
    final media = [for (final m in widget.s['media'] as List? ?? const []) m as Map<String, dynamic>];
    return ListView(padding: const EdgeInsets.fromLTRB(Space.gutter, Space.md, Space.gutter, Space.xxl), children: [
      InfoBanner(icon: Icons.photo_camera_back_outlined, tone: media.length >= 3 ? Tone.success : Tone.brand, text: '${media.length} photo(s). Add at least 3: the first is the cover. Landscape, well lit, no text or watermarks.'),
      const SizedBox(height: 12),
      Collapse(show: _progress != null, child: Padding(padding: const EdgeInsets.only(bottom: Space.sm), child: SmoothProgress(value: _progress == 0 ? null : _progress))),
      GridView.count(
        crossAxisCount: 3,
        shrinkWrap: true,
        physics: const NeverScrollableScrollPhysics(),
        mainAxisSpacing: 8,
        crossAxisSpacing: 8,
        children: [
          for (final (i, m) in media.indexed)
            Stack(fit: StackFit.expand, children: [
              ClipRRect(
                borderRadius: Radii.rControl,
                child: Image.network('${m['thumb_url'] ?? m['url']}', fit: BoxFit.cover, frameBuilder: (_, child, frame, sync) => sync ? child : AnimatedOpacity(opacity: frame == null ? 0 : 1, duration: Motion.of(context, Motion.medium), child: child), errorBuilder: (_, _, _) => ColoredBox(color: context.colors.surfaceContainerHigh, child: const Icon(Icons.image_not_supported_outlined))),
              ),
              if (i == 0) const Positioned(left: 4, top: 4, child: Chip(label: Text('Cover'), visualDensity: VisualDensity.compact)),
              if (m['status'] != 'READY') Positioned(left: 4, bottom: 4, child: StatusChip(m['status'] as String?)),
              Positioned(
                right: 0,
                top: 0,
                child: IconButton.filledTonal(
                  tooltip: 'Remove photo',
                  icon: const Icon(Icons.close, size: 18),
                  onPressed: () => runAction(context, () async {
                    await ref.read(listingRepositoryProvider).removeMedia(widget.s['id'] as String, m['id'] as String);
                    _refresh(ref, widget.s['id'] as String);
                  }),
                ),
              ),
            ]),
          InkWell(
            onTap: _progress == null ? _add : null,
            borderRadius: BorderRadius.circular(8),
            child: Container(
              decoration: BoxDecoration(border: Border.all(color: Theme.of(context).colorScheme.outlineVariant), borderRadius: BorderRadius.circular(8)),
              child: const Column(mainAxisAlignment: MainAxisAlignment.center, children: [Icon(Icons.add_a_photo_outlined), Text('Add')]),
            ),
          ),
        ],
      ),
    ]);
  }
}

// ── Packages ──
class _PackagesTab extends ConsumerWidget {
  const _PackagesTab({required this.s});
  final Map<String, dynamic> s;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final pkgs = [for (final p in s['packages'] as List? ?? const []) p as Map<String, dynamic>];
    final schema = ref.watch(schemaProvider(_cat(s)));
    return AsyncView(
      value: schema,
      builder: (sch) => ListView(padding: const EdgeInsets.fromLTRB(Space.gutter, Space.md, Space.gutter, Space.xxl), children: [
        const Text('Packages are what customers choose and pay for. The cheapest active package is shown as "from" price.'),
        const SizedBox(height: 12),
        for (final p in pkgs)
          Card(
            child: ListTile(
              title: Text(l10n(p['name'])),
              subtitle: Text('${Money.fromJson(p['price'])?.formatted ?? ''} ${humanize(p['price_model'] as String?).toLowerCase()}${p['is_active'] == false ? ' · inactive' : ''}'),
              trailing: const Icon(Icons.edit_outlined),
              onTap: () => _edit(context, ref, sch, p),
            ),
          ),
        OutlinedButton.icon(icon: const Icon(Icons.add), label: const Text('Add package'), onPressed: () => _edit(context, ref, sch, null)),
      ]),
    );
  }

  Future<void> _edit(BuildContext context, WidgetRef ref, CategorySchema sch, Map<String, dynamic>? p) async {
    final saved = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => _PackageForm(serviceId: s['id'] as String, schema: sch, pkg: p)));
    if (saved == true) _refresh(ref, s['id'] as String);
  }
}

class _PackageForm extends ConsumerStatefulWidget {
  const _PackageForm({required this.serviceId, required this.schema, this.pkg});
  final String serviceId;
  final CategorySchema schema;
  final Map<String, dynamic>? pkg;
  @override
  ConsumerState<_PackageForm> createState() => _PackageFormState();
}

class _PackageFormState extends ConsumerState<_PackageForm> {
  late final p = widget.pkg;
  late final _name = TextEditingController(text: l10n(p?['name']));
  late final _desc = TextEditingController(text: l10n(p?['description']));
  late final _price = TextEditingController(text: p == null ? '' : ((Money.fromJson(p!['price'])?.amountMinor ?? 0) / 100).toStringAsFixed(0));
  late final _min = TextEditingController(text: '${p?['min_qty'] ?? ''}');
  late final _max = TextEditingController(text: '${p?['max_qty'] ?? ''}');
  late final _hours = TextEditingController(text: '${p?['included_hours'] ?? ''}');
  late String _model = p?['price_model'] as String? ?? widget.schema.priceModels.first;
  late bool _active = p?['is_active'] as bool? ?? true;
  late final Map<String, dynamic> _attrs = {...?(p?['attributes'] as Map?)?.cast<String, dynamic>()};
  bool _busy = false;

  @override
  void dispose() {
    for (final c in [_name, _desc, _price, _min, _max, _hours]) {
      c.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final attrs = widget.schema.attrsFor('PACKAGE');
    final priceMinor = ((double.tryParse(_price.text) ?? -1) * 100).round();
    final valid = _name.text.trim().isNotEmpty && priceMinor >= 0 && DynamicForm.validate(attrs, _attrs).isEmpty;
    final num = [FilteringTextInputFormatter.digitsOnly];
    return Scaffold(
      appBar: AppBar(
        title: Text(p == null ? 'New package' : 'Edit package'),
        actions: [
          if (p != null)
            IconButton(
              tooltip: 'Delete package',
              icon: const Icon(Icons.delete_outline),
              onPressed: () async {
                final nav = Navigator.of(context);
                if (await runAction(context, () => ref.read(listingRepositoryProvider).deletePackage(widget.serviceId, p!['id'] as String), success: 'Deleted')) nav.pop(true);
              },
            ),
        ],
      ),
      body: ListView(padding: const EdgeInsets.fromLTRB(Space.gutter, Space.md, Space.gutter, Space.xxl), children: [
        TextField(controller: _name, maxLength: 120, decoration: const InputDecoration(labelText: 'Package name, e.g. "Evening slot" or "Gold package"'), onChanged: (_) => setState(() {})),
        TextField(controller: _desc, maxLines: 3, maxLength: 3000, decoration: const InputDecoration(labelText: "What's included")),
        DropdownButtonFormField<String>(
          initialValue: _model,
          decoration: const InputDecoration(labelText: 'Price is'),
          items: [for (final m in widget.schema.priceModels) DropdownMenuItem(value: m, child: Text(humanize(m)))],
          onChanged: (v) => setState(() => _model = v ?? _model),
        ),
        const SizedBox(height: 12),
        TextField(controller: _price, keyboardType: TextInputType.number, inputFormatters: num, decoration: const InputDecoration(labelText: 'Price (₹, before GST)', prefixText: '₹ '), onChanged: (_) => setState(() {})),
        if (_model != 'FLAT') ...[
          const SizedBox(height: 12),
          Row(children: [
            Expanded(child: TextField(controller: _min, keyboardType: TextInputType.number, inputFormatters: num, decoration: InputDecoration(labelText: 'Min ${_unit()}'))),
            const SizedBox(width: 8),
            Expanded(child: TextField(controller: _max, keyboardType: TextInputType.number, inputFormatters: num, decoration: InputDecoration(labelText: 'Max ${_unit()}'))),
          ]),
        ],
        const SizedBox(height: 12),
        TextField(controller: _hours, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: const InputDecoration(labelText: 'Included hours (optional)')),
        SwitchListTile(contentPadding: EdgeInsets.zero, title: const Text('Active'), value: _active, onChanged: (v) => setState(() => _active = v)),
        if (attrs.isNotEmpty) ...[
          const Divider(),
          DynamicForm(attributes: attrs, values: _attrs, onChanged: () => setState(() {})),
        ],
        const SizedBox(height: 16),
        FilledButton(
          onPressed: !valid || _busy
              ? null
              : () async {
                  setState(() => _busy = true);
                  final nav = Navigator.of(context);
                  final ok = await runAction(context, () => ref.read(listingRepositoryProvider).savePackage(widget.serviceId, p?['id'] as String?, {
                        'name': {'en': _name.text.trim()},
                        'description': _desc.text.trim().isEmpty ? null : {'en': _desc.text.trim()},
                        'price_model': _model,
                        'price_minor': priceMinor,
                        if (int.tryParse(_min.text) != null) 'min_qty': int.parse(_min.text),
                        'max_qty': int.tryParse(_max.text),
                        'included_hours': double.tryParse(_hours.text),
                        'is_active': _active,
                        'attributes': _attrs,
                      }), success: 'Saved');
                  if (mounted) setState(() => _busy = false);
                  if (ok) nav.pop(true);
                },
          child: Text(_busy ? 'Saving…' : 'Save package'),
        ),
      ]),
    );
  }

  String _unit() => switch (_model) { 'PER_PERSON' => 'guests', 'PER_HOUR' => 'hours', 'PER_DAY' => 'days', 'PER_KM' => 'km', 'PER_NIGHT' => 'nights', _ => 'qty' };
}

// ── Availability: link resources + weekly slots ──
class _AvailabilityTab extends ConsumerWidget {
  const _AvailabilityTab({required this.s});
  final Map<String, dynamic> s;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final model = _model(s);
    final allowed = modelResources[model] ?? const <String>[];
    final res = ref.watch(resourcesProvider);
    final serviceId = s['id'] as String;
    return AsyncView(
      value: res,
      onRetry: () => ref.invalidate(resourcesProvider),
      builder: (all) {
        final usable = all.where((r) => allowed.contains(r.type)).toList();
        final linked = usable.where((r) => r.serviceIds.contains(serviceId)).map((r) => r.id).toSet();
        Future<void> setLinks(Set<String> ids) => runAction(context, () async {
              await ref.read(listingRepositoryProvider).linkResources(serviceId, ids.toList());
              ref.invalidate(resourcesProvider);
              _refresh(ref, serviceId);
            });
        return ListView(padding: const EdgeInsets.fromLTRB(Space.gutter, Space.md, Space.gutter, Space.xxl), children: [
          Text(model == 'QUOTE_ONLY' ? 'Quote-only listings do not need resources.' : 'Which ${allowed.map((t) => humanize(t).toLowerCase()).join(' / ')} can customers book through this listing? Bookings reserve them so you are never double-booked.'),
          const SizedBox(height: 12),
          for (final r in usable)
            Card(
              child: Column(children: [
                CheckboxListTile(
                  value: linked.contains(r.id),
                  title: Text(r.name),
                  subtitle: Text('${humanize(r.type)}${r.seating != null ? ' · ${r.seating} seats' : ''}${r.defaultQty > 1 ? ' · qty ${r.defaultQty}' : ''}'),
                  onChanged: (on) => setLinks(on == true ? {...linked, r.id} : ({...linked}..remove(r.id))),
                ),
                if (r.capacityMode == 'EXCLUSIVE' || r.type == 'HALL')
                  Align(
                    alignment: Alignment.centerRight,
                    child: TextButton.icon(
                      icon: const Icon(Icons.schedule),
                      label: const Text('Weekly time slots'),
                      onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => _RulesEditor(resource: r))),
                    ),
                  ),
              ]),
            ),
          OutlinedButton.icon(
            icon: const Icon(Icons.add),
            label: Text('Add ${humanize(allowed.isEmpty ? 'resource' : allowed.first).toLowerCase()}'),
            onPressed: allowed.isEmpty ? null : () => _addResource(context, ref, allowed, serviceId, linked),
          ),
        ]);
      },
    );
  }

  Future<void> _addResource(BuildContext context, WidgetRef ref, List<String> types, String serviceId, Set<String> linked) async {
    final name = TextEditingController();
    final seats = TextEditingController();
    final qty = TextEditingController(text: '1');
    String type = types.first;
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => StatefulBuilder(
        builder: (c, set) => AlertDialog(
          title: const Text('New resource'),
          content: Column(mainAxisSize: MainAxisSize.min, children: [
            if (types.length > 1)
              DropdownButtonFormField<String>(
                initialValue: type,
                items: [for (final t in types) DropdownMenuItem(value: t, child: Text(humanize(t)))],
                onChanged: (v) => set(() => type = v ?? type),
              ),
            TextField(controller: name, decoration: const InputDecoration(labelText: 'Name, e.g. "Main hall" or "Team A"'), onChanged: (_) => set(() {})),
            if (type == 'HALL') TextField(controller: seats, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Seating capacity')),
            if (type != 'HALL') TextField(controller: qty, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'How many (units / plates / rooms per day)')),
          ]),
          actions: [
            TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Cancel')),
            FilledButton(onPressed: name.text.trim().isEmpty ? null : () => Navigator.pop(c, true), child: const Text('Create')),
          ],
        ),
      ),
    );
    final body = {
      'resource_type': type,
      'name': name.text.trim(),
      if (int.tryParse(seats.text) != null) 'seating_capacity': int.parse(seats.text),
      if (type != 'HALL' && int.tryParse(qty.text) != null) 'default_qty': int.parse(qty.text),
    };
    name.dispose();
    seats.dispose();
    qty.dispose();
    if (ok != true || !context.mounted) return;
    await runAction(context, () async {
      final repo = ref.read(listingRepositoryProvider);
      final id = await repo.createResource(body);
      await repo.linkResources(serviceId, [...linked, id]);
      ref.invalidate(resourcesProvider);
      _refresh(ref, serviceId);
    }, success: 'Added and linked');
  }
}

class _RulesEditor extends ConsumerStatefulWidget {
  const _RulesEditor({required this.resource});
  final Resource resource;
  @override
  ConsumerState<_RulesEditor> createState() => _RulesEditorState();
}

class _RulesEditorState extends ConsumerState<_RulesEditor> {
  List<SlotRule>? _rules;
  bool _busy = false;
  static const _days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  @override
  void initState() {
    super.initState();
    ref.read(listingRepositoryProvider).rules(widget.resource.id).then((r) => mounted ? setState(() => _rules = r) : null, onError: (Object e) {
      if (mounted) setState(() => _rules = []);
    });
  }

  String _fmt(TimeOfDay t) => '${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}';
  TimeOfDay _parse(String s) => TimeOfDay(hour: int.parse(s.substring(0, 2)), minute: int.parse(s.substring(3, 5)));

  Future<void> _edit(SlotRule? r, int weekday) async {
    final rule = r ?? SlotRule(weekday: weekday, start: '09:00', end: '15:00');
    final name = TextEditingController(text: rule.name ?? '');
    final price = TextEditingController(text: rule.priceMinor == null ? '' : '${rule.priceMinor! ~/ 100}');
    var start = rule.start, end = rule.end;
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => StatefulBuilder(
        builder: (c, set) => AlertDialog(
          title: Text('${_days[rule.weekday]} slot'),
          content: Column(mainAxisSize: MainAxisSize.min, children: [
            TextField(controller: name, decoration: const InputDecoration(labelText: 'Slot name, e.g. Morning')),
            Row(children: [
              Expanded(
                child: TextButton(
                  onPressed: () async {
                    final t = await showTimePicker(context: c, initialTime: _parse(start));
                    if (t != null) set(() => start = _fmt(t));
                  },
                  child: Text('From $start'),
                ),
              ),
              Expanded(
                child: TextButton(
                  onPressed: () async {
                    final t = await showTimePicker(context: c, initialTime: _parse(end));
                    if (t != null) set(() => end = _fmt(t));
                  },
                  child: Text('To $end'),
                ),
              ),
            ]),
            TextField(controller: price, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Slot price ₹ (optional, else package price)')),
          ]),
          actions: [
            if (r != null) TextButton(onPressed: () => Navigator.pop(c, null), child: const Text('Cancel')),
            if (r != null)
              TextButton(
                onPressed: () {
                  setState(() => _rules!.remove(r));
                  Navigator.pop(c, false);
                },
                child: const Text('Delete'),
              ),
            if (r == null) TextButton(onPressed: () => Navigator.pop(c, null), child: const Text('Cancel')),
            FilledButton(onPressed: () => Navigator.pop(c, true), child: const Text('OK')),
          ],
        ),
      ),
    );
    if (ok == true) {
      setState(() {
        rule
          ..name = name.text.trim().isEmpty ? null : name.text.trim()
          ..start = start
          ..end = end
          ..crossesMidnight = end.compareTo(start) <= 0
          ..priceMinor = int.tryParse(price.text) == null ? null : int.parse(price.text) * 100;
        if (r == null) _rules!.add(rule);
      });
    }
    name.dispose();
    price.dispose();
  }

  void _copyToAll(int from) => setState(() {
        final src = _rules!.where((r) => r.weekday == from).toList();
        _rules!.removeWhere((r) => r.weekday != from);
        for (var d = 0; d < 7; d++) {
          if (d == from) continue;
          _rules!.addAll(src.map((r) => SlotRule(weekday: d, start: r.start, end: r.end, name: r.name, priceMinor: r.priceMinor, crossesMidnight: r.crossesMidnight)));
        }
      });

  @override
  Widget build(BuildContext context) {
    final rules = _rules;
    return Scaffold(
      appBar: AppBar(title: Text('${widget.resource.name}: slots')),
      body: rules == null
          ? const SkeletonView(kind: SkeletonKind.list, count: 7)
          : ListView(padding: const EdgeInsets.fromLTRB(Space.gutter, Space.md, Space.gutter, Space.xxl), children: [
              Padding(padding: const EdgeInsets.only(bottom: Space.sm), child: Text('Times customers can book each weekday (IST). Slots on the same day must not partly overlap.', style: context.text.bodySmall)),
              for (var d = 0; d < 7; d++)
                Card(
                  child: Padding(
                    padding: const EdgeInsets.all(8),
                    child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      SizedBox(width: 44, child: Padding(padding: const EdgeInsets.only(top: 8), child: Text(_days[d], style: const TextStyle(fontWeight: FontWeight.bold)))),
                      Expanded(
                        child: Wrap(spacing: 6, runSpacing: 6, children: [
                          for (final r in rules.where((r) => r.weekday == d))
                            InputChip(label: Text('${r.name != null ? '${r.name} ' : ''}${r.start}–${r.end}${r.priceMinor != null ? ' · ${rupees(r.priceMinor!)}' : ''}'), onPressed: () => _edit(r, d)),
                          ActionChip(avatar: const Icon(Icons.add, size: 16), label: const Text('Slot'), onPressed: () => _edit(null, d)),
                        ]),
                      ),
                      PopupMenuButton<String>(
                        tooltip: 'More',
                        itemBuilder: (_) => const [PopupMenuItem(value: 'copy', child: Text('Copy to all days'))],
                        onSelected: (_) => _copyToAll(d),
                      ),
                    ]),
                  ),
                ),
              const SizedBox(height: 16),
              FilledButton(
                onPressed: _busy
                    ? null
                    : () async {
                        setState(() => _busy = true);
                        final nav = Navigator.of(context);
                        final ok = await runAction(context, () => ref.read(listingRepositoryProvider).saveRules(widget.resource.id, rules), success: 'Slots saved');
                        if (mounted) setState(() => _busy = false);
                        if (ok) nav.pop();
                      },
                child: Text(_busy ? 'Saving…' : 'Save slots'),
              ),
            ]),
    );
  }
}

// ── Publish ──
class _PublishTab extends ConsumerWidget {
  const _PublishTab({required this.s});
  final Map<String, dynamic> s;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final id = s['id'] as String;
    final status = s['status'] as String;
    final ready = ref.watch(readinessProvider(id));
    final repo = ref.read(listingRepositoryProvider);
    Future<void> act(String verb, String msg) async {
      if (await runAction(context, () => repo.action(id, verb), success: msg)) _refresh(ref, id);
    }

    return ListView(padding: const EdgeInsets.fromLTRB(Space.gutter, Space.md, Space.gutter, Space.xxl), children: [
      if (s['rejection_reason'] != null && status == 'REJECTED')
        Padding(padding: const EdgeInsets.only(bottom: Space.md), child: InfoBanner(icon: Icons.report_outlined, tone: Tone.danger, title: 'Review feedback', text: '${s['rejection_reason']}')),
      InfoBanner(icon: status == 'PUBLISHED' ? Icons.storefront : Icons.info_outline, tone: StatusChip.toneOf(status == 'DRAFT' ? 'PENDING' : status), text: switch (status) {
        'DRAFT' || 'REJECTED' => 'When everything below is ticked, submit for review. We usually review within 1 working day.',
        'PENDING_REVIEW' => 'Waiting for review. You can withdraw to make changes.',
        'PUBLISHED' => 'Live. Customers can find and book this listing.',
        'INACTIVE' => 'Hidden from customers. Existing bookings are unaffected.',
        _ => humanize(status),
      }),
      const SizedBox(height: 12),
      if (status == 'DRAFT' || status == 'REJECTED')
        AsyncView(
          value: ready,
          onRetry: () => ref.invalidate(readinessProvider(id)),
          builder: (missing) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            if (missing.isEmpty) const InfoBanner(icon: Icons.check_circle, tone: Tone.success, text: 'Ready to submit'),
            for (final m in missing)
              ListTile(
                dense: true,
                leading: Icon(Icons.radio_button_unchecked, color: context.tokens.waiting),
                title: Text(readinessLabels[m.split(':').first] ?? (m.startsWith('attributes') ? 'Fill required details (${m.split(':').first.replaceFirst('attributes.', '')})' : humanize(m.split(':').first))),
              ),
            const SizedBox(height: 12),
            PrimaryButton(icon: Icons.send_outlined, onPressed: missing.isEmpty ? () => act('submit', 'Submitted for review') : null, label: 'Submit for review'),
          ]),
        ),
      if (status == 'PENDING_REVIEW') OutlinedButton(onPressed: () => act('withdraw', 'Withdrawn to draft'), child: const Text('Withdraw')),
      if (status == 'PUBLISHED') OutlinedButton(onPressed: () => act('deactivate', 'Listing hidden'), child: const Text('Hide from customers')),
      if (status == 'INACTIVE') PrimaryButton(onPressed: () => act('activate', 'Listing is live again'), label: 'Show to customers'),
      if (status == 'DRAFT') ...[
        const SizedBox(height: 24),
        TextButton(
          style: TextButton.styleFrom(foregroundColor: Theme.of(context).colorScheme.error),
          onPressed: () async {
            final nav = Navigator.of(context);
            if (await runAction(context, () => repo.remove(id), success: 'Draft deleted')) {
              ref.invalidate(listingsProvider);
              nav.pop();
            }
          },
          child: const Text('Delete draft'),
        ),
      ],
    ]);
  }
}
