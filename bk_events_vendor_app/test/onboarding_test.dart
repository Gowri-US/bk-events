import 'package:bk_events_vendor_app/features/business/onboarding_form.dart';
import 'package:bk_events_vendor_app/features/home/verification_banner.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

OnboardingForm ready() => OnboardingForm()
  ..businessName = 'Anu Photography'
  ..legalType = 'PROPRIETORSHIP'
  ..categoryIds.add('cat-photo')
  ..cityId = 'city-kochi'
  ..line1 = '12 MG Road, Kochi'
  ..postalCode = '682016'
  ..holderName = 'Anu V'
  ..accountNo = '123456789012'
  ..accountConfirm = '123456789012'
  ..ifsc = 'hdfc0001234'
  ..pan = 'abcde1234f'
  ..aadhaarLast4 = '4321'
  ..documents.addAll({'ID_PROOF': 'm1', 'PAN': 'm2', 'BANK_PROOF': 'm3'});

void main() {
  test('a complete form has no problems', () {
    expect(ready().problems(needsFssai: false), isEmpty);
  });

  test('toJson builds working_hours with closed days as null and upper-cases PAN/IFSC', () {
    final f = ready()..hours['sun'] = null;
    final j = f.toJson();
    expect((j['working_hours'] as Map)['mon'], {'open': '09:00', 'close': '18:00'});
    expect((j['working_hours'] as Map)['sun'], isNull);
    expect(j['pan'], 'ABCDE1234F');
    expect((j['bank'] as Map)['ifsc'], 'HDFC0001234');
    expect(j['documents'], containsAll([
      {'doc_type': 'ID_PROOF', 'media_id': 'm1'},
      {'doc_type': 'PAN', 'media_id': 'm2'},
      {'doc_type': 'BANK_PROOF', 'media_id': 'm3'},
    ]));
    expect(j.containsKey('gstin'), isFalse);
  });

  test('Aadhaar, PAN and bank proof photos are required', () {
    final f = ready()..documents.clear();
    expect(f.problems(needsFssai: false), containsAll(['Add a photo of the Aadhaar card', 'Add a photo of the PAN card', 'Add a cancelled cheque or passbook photo']));
  });

  test('GST certificate becomes required once a GSTIN is entered', () {
    final f = ready()..gstin = '27ABCDE1234F1Z5';
    expect(f.problems(needsFssai: false), contains('Add the GST certificate'));
    f.documents['GST_CERT'] = 'm4';
    expect(f.problems(needsFssai: false), isNot(contains('Add the GST certificate')));
  });

  test('FSSAI number and certificate are required only for categories that need them', () {
    expect(ready().problems(needsFssai: false).where((p) => p.contains('FSSAI')), isEmpty);
    expect(ready().problems(needsFssai: true), containsAll(['Enter the 14-digit FSSAI licence number', 'Add the FSSAI licence']));
  });

  test('account number confirmation must match', () {
    expect((ready()..accountConfirm = '999').problems(needsFssai: false), contains('Account numbers do not match'));
  });

  test('Aadhaar accepts exactly the last 4 digits', () {
    expect((ready()..aadhaarLast4 = '123456789012').problems(needsFssai: false), contains('Enter only the last 4 digits of Aadhaar'));
    expect((ready()..aadhaarLast4 = '432').problems(needsFssai: false), contains('Enter only the last 4 digits of Aadhaar'));
  });

  test('closing time must be after opening time', () {
    final f = ready()..hours['mon'] = (open: '18:00', close: '09:00');
    expect(f.problems(needsFssai: false), contains('Monday: closing time must be after opening time'));
  });

  testWidgets('home shows "Under verification" for a submitted business', (t) async {
    await t.pumpWidget(const MaterialApp(home: Scaffold(body: VerificationBanner(status: 'PENDING'))));
    expect(find.textContaining('Under verification'), findsOneWidget);
  });

  testWidgets('no banner once the business is approved', (t) async {
    await t.pumpWidget(const MaterialApp(home: Scaffold(body: VerificationBanner(status: 'ACTIVE'))));
    expect(find.textContaining('Under verification'), findsNothing);
  });
}
