import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/api/media_upload.dart';
import '../../core/format.dart';
import '../../core/providers.dart';
import '../../core/widgets/common.dart';
import '../business/business_repository.dart';
import '../home/verification_banner.dart';
import '../business/business_screens.dart';
import 'kyc_forms.dart';
import 'profile_repository.dart';

/// V19: business profile, verification, bank, listings, switch business, sign out.
/// Business profile image (shown to customers and on the admin vendor page). Tap to take or choose a photo.
class _ProfileImage extends ConsumerStatefulWidget {
  const _ProfileImage({required this.profile});
  final VendorProfile profile;
  @override
  ConsumerState<_ProfileImage> createState() => _ProfileImageState();
}

class _ProfileImageState extends ConsumerState<_ProfileImage> {
  bool _busy = false;

  Future<void> _change() async {
    final camera = await showModalBottomSheet<bool>(
      context: context,
      showDragHandle: true,
      builder: (c) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          ListTile(leading: const Icon(Icons.photo_camera_outlined), title: const Text('Take photo'), onTap: () => Navigator.pop(c, true)),
          ListTile(leading: const Icon(Icons.photo_library_outlined), title: const Text('Choose from gallery'), onTap: () => Navigator.pop(c, false)),
        ]),
      ),
    );
    if (camera == null || !mounted) return;
    setState(() => _busy = true);
    await runAction(context, () async {
      final file = await pickImage(camera: camera);
      if (file == null) return;
      final id = await uploadMedia(ref.read(apiProvider), MediaPurpose.avatar, file);
      await ProfileActions(ref).setLogo(id);
    }, success: 'Profile image updated');
    if (mounted) setState(() => _busy = false);
  }

  @override
  Widget build(BuildContext context) {
    final p = widget.profile;
    final canEdit = p.role == 'OWNER' || p.role == 'MANAGER';
    final image = p.logoUrl == null
        ? InitialsAvatar(name: p.businessName.isEmpty ? '?' : p.businessName, size: 56, icon: p.businessName.isEmpty ? Icons.storefront : null)
        : ClipRRect(borderRadius: Radii.rControl, child: Image.network(p.logoUrl!, width: 56, height: 56, fit: BoxFit.cover, errorBuilder: (_, _, _) => InitialsAvatar(name: p.businessName, size: 56)));
    return Semantics(
      button: canEdit,
      label: canEdit ? 'Change profile image' : 'Profile image',
      child: InkWell(
        borderRadius: Radii.rControl,
        onTap: canEdit && !_busy ? _change : null,
        child: Stack(clipBehavior: Clip.none, children: [
          SizedBox(width: 56, height: 56, child: _busy ? const Center(child: CircularProgressIndicator(strokeWidth: 2)) : image),
          if (canEdit)
            Positioned(
              right: -4,
              bottom: -4,
              child: CircleAvatar(radius: 11, backgroundColor: context.colors.primary, child: Icon(Icons.edit, size: 12, color: context.colors.onPrimary)),
            ),
        ]),
      ),
    );
  }
}

class MoreScreen extends ConsumerWidget {
  const MoreScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final profile = ref.watch(profileProvider);
    final businesses = ref.watch(businessesProvider).value ?? const <Business>[];
    void push(Widget w) => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => w));

    Widget row(IconData icon, String title, VoidCallback onTap, {Tone tone = Tone.brand, Color? color, bool chevron = true}) => ListTile(
          leading: IconTile(icon, tone: tone),
          title: Text(title, style: color == null ? null : context.text.titleSmall?.copyWith(color: color)),
          trailing: chevron ? Icon(Icons.chevron_right, color: context.tokens.muted) : null,
          onTap: onTap,
        );

    return Scaffold(
      appBar: AppBar(title: const Text('More')),
      body: AsyncView(
        value: profile,
        skeleton: SkeletonKind.list,
        skeletonCount: 7,
        onRetry: () => ref.invalidate(profileProvider),
        builder: (p) {
          var i = 0;
          Widget step(Widget w) => Reveal(index: i++, child: w);
          return ListView(padding: const EdgeInsets.fromLTRB(Space.md, Space.xs, Space.md, Space.xxl), children: [
            step(Card(
              child: Padding(
                padding: const EdgeInsets.all(Space.md),
                child: Row(children: [
                  _ProfileImage(profile: p),
                  const SizedBox(width: Space.md),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(p.businessName, style: context.text.titleLarge, maxLines: 2, overflow: TextOverflow.ellipsis),
                      const SizedBox(height: 2),
                      Text('${humanize(p.role)}, ${p.categories.map((c) => c.name).join(', ')}', style: context.text.bodySmall, maxLines: 2, overflow: TextOverflow.ellipsis),
                      const SizedBox(height: Space.xs),
                      StatusChip(p.status),
                    ]),
                  ),
                ]),
              ),
            )),
            if (!(p.status == 'APPROVED' || p.status == 'ACTIVE')) step(Padding(padding: const EdgeInsets.only(top: Space.md), child: VerificationBanner(status: p.status))),
            step(GroupedList(title: 'Your business', children: [
              row(Icons.storefront_outlined, 'My listings', () => context.push('/listings')),
              row(Icons.edit_outlined, 'Business details', () => push(BusinessDetailsForm(profile: p))),
              row(Icons.verified_user_outlined, 'Verification & documents', () => context.push('/verification')),
              row(Icons.workspace_premium_outlined, 'Subscription', () => context.push('/subscription')),
              if (p.isOwner) row(Icons.account_balance_outlined, 'Bank accounts', () => push(const BankAccountsScreen())),
              if (p.role == 'OWNER' || p.role == 'MANAGER') row(Icons.groups_outlined, 'Team', () => context.push('/staff')),
            ])),
            step(GroupedList(title: 'Customers', children: [
              row(Icons.forum_outlined, 'Messages', () => context.push('/messages')),
              row(Icons.request_quote_outlined, 'Quote requests', () => context.push('/rfqs')),
              row(Icons.star_outline, 'Reviews', () => context.push('/reviews')),
            ])),
            step(GroupedList(title: 'Account', children: [
              if (businesses.length > 1) row(Icons.swap_horiz, 'Switch business', () => ref.read(sessionProvider.notifier).selectVendor(null), tone: Tone.neutral, chevron: false),
              row(Icons.add_business_outlined, 'Register another business',
                  () => push(Scaffold(appBar: AppBar(title: const Text('New business')), body: const RegisterBusinessForm())),
                  tone: Tone.neutral),
              row(Icons.logout, 'Sign out', () async {
                final ok = await showDialog<bool>(
                  context: context,
                  builder: (c) => AlertDialog(
                    icon: Icon(Icons.logout, color: c.colors.error),
                    title: const Text('Sign out?'),
                    content: const Text('You can sign back in with your mobile number or email.'),
                    actions: [
                      TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Cancel')),
                      FilledButton(style: FilledButton.styleFrom(backgroundColor: c.colors.error), onPressed: () => Navigator.pop(c, true), child: const Text('Sign out')),
                    ],
                  ),
                );
                if (ok == true) await ref.read(sessionProvider.notifier).signOut();
              }, tone: Tone.danger, color: context.colors.error, chevron: false),
            ])),
          ]);
        },
      ),
    );
  }
}
