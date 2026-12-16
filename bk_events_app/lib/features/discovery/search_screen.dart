import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';

import '../../core/api/api_exception.dart';
import '../../core/catalog.dart';
import '../../core/widgets/common.dart';
import 'discovery_repository.dart';
import 'service_card.dart';

const _sorts = <(String, String)>[
  ('relevance', 'Relevance'),
  ('price_asc', 'Price: low to high'),
  ('price_desc', 'Price: high to low'),
  ('rating', 'Top rated'),
  ('popularity', 'Popular'),
];

/// C8 + C9: search box with suggestions, category chips, filters, sort, infinite list.
class SearchScreen extends ConsumerStatefulWidget {
  const SearchScreen({super.key, this.initial = const SearchFilters()});
  final SearchFilters initial;
  @override
  ConsumerState<SearchScreen> createState() => _SearchScreenState();
}

class _SearchScreenState extends ConsumerState<SearchScreen> {
  late SearchFilters _f = widget.initial;
  late final _q = TextEditingController(text: widget.initial.q ?? '');
  final _scroll = ScrollController();
  final _items = <ServiceCard>[];
  String? _cursor;
  int _total = 0;
  bool _loading = false, _first = true;
  Object? _error;
  int _generation = 0;
  Timer? _debounce;
  List<({String id, String name})> _suggestCats = [];
  List<({String id, String title})> _suggestServices = [];

  @override
  void initState() {
    super.initState();
    _scroll.addListener(() {
      if (_scroll.position.extentAfter < 600 && _cursor != null && !_loading) _load();
    });
    _reload();
  }

  @override
  void didUpdateWidget(covariant SearchScreen old) {
    super.didUpdateWidget(old);
    if (old.initial != widget.initial) {
      _f = widget.initial;
      _q.text = widget.initial.q ?? '';
      _reload();
    }
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _q.dispose();
    _scroll.dispose();
    super.dispose();
  }

  void _apply(SearchFilters next) {
    _f = next;
    _reload();
  }

  void _reload() {
    _generation++;
    setState(() {
      _items.clear();
      _cursor = null;
      _first = true;
      _error = null;
    });
    _load();
  }

  Future<void> _load() async {
    final gen = _generation;
    setState(() => _loading = true);
    try {
      final city = ref.read(selectedCityProvider) ?? ref.read(meProvider).value?.defaultCityId;
      final page = await ref.read(discoveryRepositoryProvider).search(_f, city, cursor: _first ? null : _cursor);
      if (gen != _generation || !mounted) return;
      setState(() {
        _items.addAll(page.items);
        _cursor = page.nextCursor;
        _total = page.total;
        _first = false;
      });
    } catch (e) {
      if (gen == _generation && mounted) setState(() => _error = e);
    } finally {
      if (gen == _generation && mounted) setState(() => _loading = false);
    }
  }

  void _onQuery(String v) {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 350), () async {
      final q = v.trim();
      if (q.length >= 2) {
        try {
          final s = await ref.read(discoveryRepositoryProvider).suggest(q, ref.read(selectedCityProvider));
          if (mounted && _q.text.trim() == q) setState(() => (_suggestCats = s.categories, _suggestServices = s.services));
        } on ApiException {
          // suggestions are best-effort
        }
      } else {
        setState(() => (_suggestCats = [], _suggestServices = []));
      }
    });
  }

  void _submit() {
    setState(() => (_suggestCats = [], _suggestServices = []));
    FocusScope.of(context).unfocus();
    _f = _f.copyWith(q: _q.text.trim());
    _reload();
  }

  @override
  Widget build(BuildContext context) {
    final cats = ref.watch(categoriesProvider).value ?? const <Category>[];
    final showSuggest = _suggestCats.isNotEmpty || _suggestServices.isNotEmpty;
    return Scaffold(
      appBar: AppBar(
        titleSpacing: 12,
        title: TextField(
          controller: _q,
          textInputAction: TextInputAction.search,
          decoration: InputDecoration(
            hintText: 'Search halls, caterers, decorators…',
            prefixIcon: const Icon(Icons.search_rounded),
            suffixIcon: _q.text.isEmpty
                ? null
                : IconButton(
                    tooltip: 'Clear',
                    icon: const Icon(Icons.close_rounded),
                    onPressed: () {
                      _q.clear();
                      _onQuery('');
                      _f = _f.copyWith(q: '');
                      _reload();
                    },
                  ),
          ),
          onChanged: (v) {
            setState(() {});
            _onQuery(v);
          },
          onSubmitted: (_) => _submit(),
        ),
      ),
      body: Column(children: [
        SizedBox(
          height: 56,
          child: ListView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.symmetric(horizontal: Space.gutter, vertical: Space.xs), children: [
            Padding(
              padding: const EdgeInsets.only(right: 8),
              child: FilterChip(
                avatar: const Icon(Icons.tune_rounded, size: 18),
                label: Text(_f.activeCount == 0 ? 'Filters' : 'Filters (${_f.activeCount})'),
                selected: _f.activeCount > 0,
                onSelected: (_) => _openFilters(),
              ),
            ),
            Padding(
              padding: const EdgeInsets.only(right: 8),
              child: ActionChip(
                avatar: const Icon(Icons.swap_vert_rounded, size: 18),
                label: Text(_sorts.firstWhere((s) => s.$1 == _f.sort, orElse: () => _sorts.first).$2),
                onPressed: _openSort,
              ),
            ),
            ChoiceChip(label: const Text('All'), selected: _f.categoryId == null, onSelected: (_) => _apply(_f.copyWith(clearCategory: true))),
            for (final c in cats)
              Padding(
                padding: const EdgeInsets.only(left: 8),
                child: ChoiceChip(
                  label: Text(c.name),
                  selected: _f.categoryId == c.id,
                  onSelected: (_) => _apply(_f.copyWith(categoryId: c.id, categoryName: c.name)),
                ),
              ),
          ]),
        ),
        Divider(height: 1, color: context.tokens.hairline),
        Expanded(child: FadeSwitch(child: KeyedSubtree(key: ValueKey(showSuggest), child: showSuggest ? _suggestions() : _results()))),
      ]),
    );
  }

  Widget _suggestions() => ListView(padding: const EdgeInsets.symmetric(vertical: Space.xs), children: [
        for (final c in _suggestCats)
          ListTile(
            leading: const IconTile(Icons.category_outlined),
            title: Text(c.name),
            subtitle: const Text('Category'),
            onTap: () {
              setState(() => (_suggestCats = [], _suggestServices = []));
              _q.clear();
              _f = _f.copyWith(q: '', categoryId: c.id, categoryName: c.name);
              _reload();
            },
          ),
        for (final s in _suggestServices)
          ListTile(leading: const IconTile(Icons.storefront_outlined, tone: Tone.neutral), title: Text(s.title), trailing: const Icon(Icons.north_west_rounded, size: 18), onTap: () => context.push('/service/${s.id}')),
        ListTile(leading: const IconTile(Icons.search_rounded, tone: Tone.neutral), title: Text('Search for "${_q.text.trim()}"'), onTap: _submit),
      ]);

  Widget _results() {
    if (_first && _loading) return const SingleChildScrollView(physics: NeverScrollableScrollPhysics(), padding: EdgeInsets.all(Space.gutter), child: ServiceCardSkeleton(count: 3));
    if (_error != null && _items.isEmpty) return ErrorPanel(error: _error!, onRetry: _reload);
    if (_items.isEmpty) {
      return EmptyState(
        icon: Icons.search_off_rounded,
        title: _f.date != null ? 'Nothing free on ${_fmtDate(_f.date!)}' : 'No matches',
        message: 'Try another date, fewer filters or a different category.',
        tone: Tone.neutral,
        action: _f.activeCount > 0 ? OutlinedButton(onPressed: () => _apply(SearchFilters(q: _f.q, categoryId: _f.categoryId, categoryName: _f.categoryName)), child: const Text('Clear filters')) : null,
      );
    }
    return RefreshIndicator(
      onRefresh: () async => _reload(),
      child: ListView.separated(
        controller: _scroll,
        padding: const EdgeInsets.fromLTRB(Space.gutter, Space.sm, Space.gutter, Space.xl),
        itemCount: _items.length + 2,
        separatorBuilder: (_, i) => SizedBox(height: i == 0 ? Space.xs : Space.md),
        itemBuilder: (_, i) {
          if (i == 0) return Text('$_total result${_total == 1 ? '' : 's'}${_f.categoryName != null ? ' in ${_f.categoryName}' : ''}', style: context.text.labelLarge?.copyWith(color: context.tokens.muted, fontFeatures: tabular));
          if (i == _items.length + 1) {
            if (_loading) return const ServiceCardSkeleton(count: 1);
            if (_error != null) return ErrorPanel(error: _error!, onRetry: _load, compact: true);
            return const SizedBox(height: 8);
          }
          return Reveal(key: ValueKey(_items[i - 1].id), index: i - 1 < 8 ? i - 1 : 99, child: ServiceCardView(card: _items[i - 1]));
        },
      ),
    );
  }

  static String _fmtDate(String ymd) => DateFormat('d MMM').format(DateTime.parse(ymd));

  Future<void> _openSort() async {
    final v = await showModalBottomSheet<String>(
      context: context,
      builder: (c) => SafeArea(
        child: RadioGroup<String>(
          groupValue: _f.sort,
          onChanged: (v) => Navigator.pop(c, v),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Padding(padding: const EdgeInsets.fromLTRB(Space.xl, 0, Space.xl, Space.xs), child: Text('Sort by', style: Theme.of(c).textTheme.titleLarge)),
            for (final s in _sorts) RadioListTile<String>(value: s.$1, title: Text(s.$2), contentPadding: const EdgeInsets.symmetric(horizontal: Space.md)),
          ]),
        ),
      ),
    );
    if (v != null && v != _f.sort) _apply(_f.copyWith(sort: v));
  }

  Future<void> _openFilters() async {
    final next = await showModalBottomSheet<SearchFilters>(context: context, isScrollControlled: true, builder: (_) => _FilterSheet(initial: _f));
    if (next != null) _apply(next);
  }
}

class _FilterSheet extends StatefulWidget {
  const _FilterSheet({required this.initial});
  final SearchFilters initial;
  @override
  State<_FilterSheet> createState() => _FilterSheetState();
}

class _FilterSheetState extends State<_FilterSheet> {
  late SearchFilters f = widget.initial;
  late final _min = TextEditingController(text: f.priceMinRupees?.toString() ?? '');
  late final _max = TextEditingController(text: f.priceMaxRupees?.toString() ?? '');
  late final _guests = TextEditingController(text: f.guests?.toString() ?? '');

  @override
  void dispose() {
    _min.dispose();
    _max.dispose();
    _guests.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final digits = [FilteringTextInputFormatter.digitsOnly];
    return Padding(
      padding: EdgeInsets.fromLTRB(Space.xl, 0, Space.xl, Space.md + MediaQuery.of(context).viewInsets.bottom),
      child: SingleChildScrollView(
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text('Filters', style: Theme.of(context).textTheme.titleLarge),
          const SizedBox(height: Space.md),
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: const IconTile(Icons.event_rounded),
            title: Text(f.date == null ? 'Any date' : DateFormat('EEE, d MMM yyyy').format(DateTime.parse(f.date!))),
            subtitle: const Text('Show availability for your event date'),
            trailing: f.date == null ? const Icon(Icons.chevron_right) : IconButton(tooltip: 'Clear date', icon: const Icon(Icons.close), onPressed: () => setState(() => f = f.copyWith(clearDate: true))),
            onTap: () async {
              final now = DateTime.now();
              final d = await showDatePicker(context: context, firstDate: now, lastDate: now.add(const Duration(days: 730)), initialDate: f.date == null ? now : DateTime.parse(f.date!));
              if (d != null) setState(() => f = f.copyWith(date: DateFormat('yyyy-MM-dd').format(d)));
            },
          ),
          if (f.date != null)
            SwitchListTile(contentPadding: EdgeInsets.zero, title: const Text('Only show available'), value: f.availableOnly, onChanged: (v) => setState(() => f = f.copyWith(availableOnly: v))),
          const SizedBox(height: 8),
          TextField(controller: _guests, keyboardType: TextInputType.number, inputFormatters: digits, decoration: const InputDecoration(labelText: 'Guests', prefixIcon: Icon(Icons.groups_rounded))),
          const SizedBox(height: 12),
          Row(children: [
            Expanded(child: TextField(controller: _min, keyboardType: TextInputType.number, inputFormatters: digits, decoration: const InputDecoration(labelText: 'Min price ₹'))),
            const SizedBox(width: 12),
            Expanded(child: TextField(controller: _max, keyboardType: TextInputType.number, inputFormatters: digits, decoration: const InputDecoration(labelText: 'Max price ₹'))),
          ]),
          const SizedBox(height: 16),
          Text('Minimum rating', style: Theme.of(context).textTheme.titleSmall),
          const SizedBox(height: 8),
          Wrap(spacing: 8, children: [
            for (final r in [null, 3.5, 4.0, 4.5])
              ChoiceChip(
                avatar: r == null ? null : Icon(Icons.star_rounded, size: 16, color: context.tokens.star),
                label: Text(r == null ? 'Any' : '$r+'), selected: f.ratingMin == r, onSelected: (_) => setState(() => f = r == null ? f.copyWith(clearRating: true) : f.copyWith(ratingMin: r))),
          ]),
          SwitchListTile(contentPadding: EdgeInsets.zero, title: const Text('Verified vendors only'), value: f.verified, onChanged: (v) => setState(() => f = f.copyWith(verified: v))),
          const SizedBox(height: 12),
          Row(children: [
            Expanded(
              child: OutlinedButton(
                onPressed: () => Navigator.pop(context, SearchFilters(q: f.q, categoryId: f.categoryId, categoryName: f.categoryName, sort: f.sort)),
                child: const Text('Reset'),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: PrimaryButton(
                label: 'Show results',
                onPressed: () {
                  final min = int.tryParse(_min.text), max = int.tryParse(_max.text), guests = int.tryParse(_guests.text);
                  var next = f.copyWith(clearPrice: true, clearGuests: true);
                  next = next.copyWith(priceMinRupees: min, priceMaxRupees: max, guests: guests == 0 ? null : guests);
                  Navigator.pop(context, next);
                },
              ),
            ),
          ]),
        ]),
      ),
    );
  }
}
