import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:raiko_mobile/src/app.dart';
import 'package:raiko_mobile/src/core/auth/storage_service.dart';

void main() {
  testWidgets('renders mobile dashboard shell', (WidgetTester tester) async {
    FlutterSecureStorage.setMockInitialValues({
      StorageService.jwtKey: 'signed-in',
    });
    await tester.pumpWidget(RaikoMobileApp(autoStartBackend: false));
    await tester.pump();

    expect(find.text('R.A.I.K.O'), findsOneWidget);
    expect(find.text('Control your PCs from your phone.'), findsOneWidget);
  });
}
