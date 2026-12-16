import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/format.dart';
import '../../core/providers.dart';
import '../../core/widgets/common.dart';
import 'profile_repository.dart';

class StaffMember {
  StaffMember.fromJson(Map<String, dynamic> j)
    : id = j['id'] as String,
      userId = j['user_id'] as String?,
      name = j['name'] as String?,
      phone = j['phone'] as String?,
      role = j['role'] as String,
      status = j['status'] as String;
  final String id, role, status;
  final String? userId, name, phone;
}

/// What each role can do (mirrors backend vendor-access.ts VENDOR_PERMISSIONS).
const staffRoles = <String, String>{
  'MANAGER': 'Everything except bank details, earnings, payouts and submitting verification',
  'COORDINATOR': 'Bookings, calendar and messages',
  'CREW': 'Sees bookings and the calendar only',
  'ACCOUNTANT': 'Earnings and statements (read only)',
};

final staffProvider = FutureProvider.autoDispose<List<StaffMember>>((ref) async {
  ref.watch(sessionProvider.select((s) => s.vendorId));
  final r = await ref.watch(apiProvider).get<Map<String, dynamic>>('/vendor/staff');
  return [for (final s in r['data'] as List) StaffMember.fromJson(s as Map<String, dynamic>)];
});

/// V15: team list, invite by phone with a role, change role, disable/enable.
class StaffScreen extends ConsumerWidget {
  const StaffScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final staff = ref.watch(staffProvider);
    final myRole = ref.watch(profileProvider).value?.role ?? '';
    // Managers can't add or change other managers (server rule).
    bool canManage(String role) => role != 'OWNER' && (myRole == 'OWNER' || role != 'MANAGER');
    final assignable = staffRoles.keys.where((r) => myRole == 'OWNER' || r != 'MANAGER').toList();

    return Scaffold(
      appBar: AppBar(title: const Text('Team')),
      floatingActionButton: PressScale(
        child: FloatingActionButton.extended(icon: const Icon(Icons.person_add_alt), label: const Text('Add member'), onPressed: () => _invite(context, ref, assignable)),
      ),
      body: RefreshIndicator(
        onRefresh: () async {
          ref.invalidate(staffProvider);
          await ref.read(staffProvider.future);
        },
        child: AsyncView(
          value: staff,
          onRetry: () => ref.invalidate(staffProvider),
          skeleton: SkeletonKind.list,
          builder: (list) => ListView(
            padding: const EdgeInsets.fromLTRB(Space.md, Space.xs, Space.md, 104),
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(Space.xxs, 0, Space.xxs, Space.md),
                child: Text(
                  'Team members sign in to this app with their own phone number and see this business.',
                  style: context.text.bodyMedium?.copyWith(color: context.tokens.muted),
                ),
              ),
              for (final (i, s) in list.indexed)
                Reveal(
                  index: i,
                  child: Padding(
                    padding: const EdgeInsets.only(bottom: Space.sm),
                    child: Card(
                      child: ListTile(
                        leading: InitialsAvatar(name: s.name ?? s.phone ?? '?'),
                        title: Text(s.name ?? s.phone ?? 'Invited member'),
                        subtitle: Text(
                          [humanize(s.role), if (s.name != null && s.phone != null) s.phone!].join(', '),
                          style: context.text.bodySmall?.copyWith(fontFeatures: tabular),
                        ),
                        trailing: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            if (s.status != 'ACTIVE') StatusChip(s.status),
                            if (canManage(s.role))
                              PopupMenuButton<String>(
                                tooltip: 'Manage ${s.name ?? 'member'}',
                                itemBuilder: (_) => [
                                  for (final r in assignable)
                                    if (r != s.role) PopupMenuItem(value: 'role:$r', child: Text('Make ${humanize(r).toLowerCase()}')),
                                  PopupMenuItem(value: s.status == 'ACTIVE' ? 'disable' : 'enable', child: Text(s.status == 'ACTIVE' ? 'Remove access' : 'Restore access')),
                                ],
                                onSelected: (v) => _update(context, ref, s, v),
                              ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              const SizedBox(height: Space.sm),
              Card(
                child: ExpansionTile(
                  shape: const Border(),
                  collapsedShape: const Border(),
                  leading: const IconTile(Icons.help_outline, tone: Tone.neutral),
                  title: const Text('What can each role do?'),
                  children: [
                    const ListTile(dense: true, title: Text('Owner'), subtitle: Text('Everything, including bank, payouts and verification')),
                    for (final e in staffRoles.entries) ListTile(dense: true, title: Text(humanize(e.key)), subtitle: Text(e.value)),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Future<void> _update(BuildContext context, WidgetRef ref, StaffMember s, String action) async {
    final body = action.startsWith('role:') ? {'role': action.substring(5)} : {'status': action == 'disable' ? 'DISABLED' : 'ACTIVE'};
    if (action == 'disable') {
      final ok = await showDialog<bool>(
        context: context,
        builder: (c) => AlertDialog(
          title: Text('Remove ${s.name ?? 'this member'}?'),
          content: const Text('They lose access to this business straight away. You can restore it later.'),
          actions: [
            TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Cancel')),
            FilledButton(onPressed: () => Navigator.pop(c, true), child: const Text('Remove access')),
          ],
        ),
      );
      if (ok != true || !context.mounted) return;
    }
    if (await runAction(context, () => ref.read(apiProvider).patch<dynamic>('/vendor/staff/${s.id}', body: body), success: 'Updated')) ref.invalidate(staffProvider);
  }

  Future<void> _invite(BuildContext context, WidgetRef ref, List<String> roles) async {
    final phone = TextEditingController();
    String role = roles.contains('COORDINATOR') ? 'COORDINATOR' : roles.first;
    final ok = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      builder: (c) => StatefulBuilder(
        builder: (c, set) {
          final valid = RegExp(r'^[6-9]\d{9}$').hasMatch(phone.text);
          return Padding(
            padding: EdgeInsets.fromLTRB(Space.gutter, 0, Space.gutter, Space.lg + MediaQuery.of(c).viewInsets.bottom),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text('Add team member', style: c.text.titleLarge),
                const SizedBox(height: 12),
                TextField(
                  controller: phone,
                  keyboardType: TextInputType.phone,
                  inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(10)],
                  decoration: const InputDecoration(labelText: 'Their mobile number', prefixText: '+91 '),
                  onChanged: (_) => set(() {}),
                ),
                const SizedBox(height: 8),
                RadioGroup<String>(
                  groupValue: role,
                  onChanged: (v) => set(() => role = v ?? role),
                  child: Column(
                    children: [for (final r in roles) RadioListTile<String>(value: r, contentPadding: EdgeInsets.zero, title: Text(humanize(r)), subtitle: Text(staffRoles[r]!))],
                  ),
                ),
                PressScale(
                  child: FilledButton(onPressed: valid ? () => Navigator.pop(c, true) : null, child: const Text('Add')),
                ),
              ],
            ),
          );
        },
      ),
    );
    final number = '+91${phone.text}';
    phone.dispose();
    if (ok == true && context.mounted) {
      final done = await runAction(
        context,
        () => ref.read(apiProvider).post<dynamic>('/vendor/staff', body: {'phone': number, 'role': role}),
        success: 'Added. They can sign in with this number.',
      );
      if (done) ref.invalidate(staffProvider);
    }
  }
}
