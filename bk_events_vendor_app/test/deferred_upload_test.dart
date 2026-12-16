import 'package:bk_events_vendor_app/features/business/onboarding_form.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('a picked (not yet uploaded) document counts as attached', () {
    final f = OnboardingForm()..attached.addAll({'ID_PROOF', 'PAN', 'BANK_PROOF'});
    expect(f.problems(needsFssai: false).where((p) => p.startsWith('Add ')), isEmpty);
  });

  test('uploadPicked sends every picked file once, in order, and reports progress', () async {
    final uploaded = <String, String>{};
    final calls = <String>[];
    final steps = <(int, int, String)>[];
    await uploadPicked<String>({'ID_PROOF': 'a.jpg', 'PAN': 'b.jpg'}, uploaded, (type, file) async {
      calls.add(file);
      return 'media-$type';
    }, onStep: (i, n, type) => steps.add((i, n, type)));
    expect(calls, ['a.jpg', 'b.jpg']);
    expect(uploaded, {'ID_PROOF': 'media-ID_PROOF', 'PAN': 'media-PAN'});
    expect(steps, [(1, 2, 'ID_PROOF'), (2, 2, 'PAN')]);
  });

  test('a retry after a failed submit does not upload the same file again', () async {
    final uploaded = {'ID_PROOF': 'media-1'};
    final calls = <String>[];
    await uploadPicked<String>({'ID_PROOF': 'a.jpg', 'PAN': 'b.jpg'}, uploaded, (type, file) async {
      calls.add(file);
      return 'media-2';
    });
    expect(calls, ['b.jpg']);
    expect(uploaded, {'ID_PROOF': 'media-1', 'PAN': 'media-2'});
  });
}
