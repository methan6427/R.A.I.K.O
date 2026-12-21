import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:raiko_mobile/src/core/auth/auth_service.dart';
import 'package:raiko_mobile/src/core/auth/storage_service.dart';
import 'package:raiko_mobile/src/features/auth/auth_gate.dart';
import 'package:raiko_mobile/src/features/auth/login_screen.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// A backend stand-in that records every request it gets.
class FakeBackend {
  FakeBackend(this.reply);

  final Future<http.Response> Function(http.Request request) reply;
  final List<http.Request> requests = [];

  late final http.Client client = MockClient((request) {
    requests.add(request);
    return reply(request);
  });
}

http.Response json(int status, Map<String, Object?> body) =>
    http.Response(jsonEncode(body), status);

Future<String?> storedJwt() =>
    const FlutterSecureStorage().read(key: StorageService.jwtKey);

Widget gate(AuthService auth) {
  return MaterialApp(
    home: AuthGate(
      auth: auth,
      signedIn: (context, signOut) => Scaffold(
        body: Center(
          child: TextButton(
            onPressed: signOut,
            child: const Text('Signed in: sign out'),
          ),
        ),
      ),
    ),
  );
}

Finder field(String label) => find.widgetWithText(TextFormField, label);

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    FlutterSecureStorage.setMockInitialValues({});
  });

  testWidgets(
    '[SP04-C05] the sign-in form checks its fields before asking the server',
    (tester) async {
      final backend = FakeBackend((_) async => json(500, {}));
      await tester.pumpWidget(gate(AuthService(client: backend.client)));
      await tester.pumpAndSettle();

      await tester.tap(find.text('Sign In'));
      await tester.pump();
      expect(find.text('Enter your email'), findsOneWidget);
      expect(find.text('Enter your password'), findsOneWidget);

      await tester.enterText(field('Email'), 'not-an-email');
      await tester.tap(find.text('Sign In'));
      await tester.pump();
      expect(find.text('Enter a valid email address'), findsOneWidget);
      expect(backend.requests, isEmpty);
    },
  );

  testWidgets(
    '[SP04-C05] the sign-up form checks the password rules and the confirmation',
    (tester) async {
      final backend = FakeBackend((_) async => json(500, {}));
      await tester.pumpWidget(gate(AuthService(client: backend.client)));
      await tester.pumpAndSettle();
      await tester.tap(find.text("Don't have an account? Sign up"));
      await tester.pumpAndSettle();

      await tester.enterText(field('Email'), 'new@raiko.local');
      await tester.enterText(field('Password'), 'short');
      await tester.tap(find.widgetWithText(FilledButton, 'Create Account'));
      await tester.pump();
      expect(find.text('Use at least 8 characters'), findsOneWidget);

      await tester.enterText(field('Password'), 'alllowercase1');
      await tester.enterText(field('Confirm Password'), 'different');
      await tester.tap(find.widgetWithText(FilledButton, 'Create Account'));
      await tester.pump();
      expect(find.text('Add an uppercase letter and a number'), findsOneWidget);
      expect(find.text('Passwords do not match'), findsOneWidget);
      expect(backend.requests, isEmpty);
    },
  );

  testWidgets(
    '[SP04-C05] the server\'s reason and a lost connection are shown in plain words',
    (tester) async {
      var reachable = true;
      final backend = FakeBackend((_) async {
        if (!reachable) throw http.ClientException('Connection refused');
        return json(401, {'error': 'Invalid email or password'});
      });
      await tester.pumpWidget(gate(AuthService(client: backend.client)));
      await tester.pumpAndSettle();

      await tester.enterText(field('Email'), 'user@raiko.local');
      await tester.enterText(field('Password'), 'Wrong1234');
      await tester.tap(find.text('Sign In'));
      await tester.pumpAndSettle();
      expect(find.text('Invalid email or password'), findsOneWidget);
      expect(await storedJwt(), isNull);

      reachable = false;
      await tester.tap(find.text('Sign In'));
      await tester.pumpAndSettle();
      expect(find.text(AuthService.unreachableMessage), findsOneWidget);
      expect(find.byType(LoginScreen), findsOneWidget);
    },
  );

  testWidgets(
    '[SP04-C05] signing in keeps the token in secure storage and opens the app',
    (tester) async {
      final backend = FakeBackend(
        (_) async => json(200, {
          'jwt': 'jwt-from-server',
          'userId': 'u1',
          'email': 'user@raiko.local',
          'isAdmin': false,
        }),
      );
      await tester.pumpWidget(gate(AuthService(client: backend.client)));
      await tester.pumpAndSettle();

      await tester.enterText(field('Email'), ' user@raiko.local ');
      await tester.enterText(field('Password'), 'Right1234');
      await tester.tap(find.text('Sign In'));
      await tester.pumpAndSettle();

      expect(find.text('Signed in: sign out'), findsOneWidget);
      expect(await storedJwt(), 'jwt-from-server');
      final sent =
          jsonDecode(backend.requests.single.body) as Map<String, dynamic>;
      expect(sent, {'email': 'user@raiko.local', 'password': 'Right1234'});
    },
  );

  testWidgets(
    '[SP04-C05] a stored token skips sign-in, and signing out clears it',
    (tester) async {
      FlutterSecureStorage.setMockInitialValues({
        StorageService.jwtKey: 'stored-jwt',
        'other_app_value': 'kept',
      });
      final backend = FakeBackend((_) async => json(500, {}));
      await tester.pumpWidget(gate(AuthService(client: backend.client)));
      await tester.pumpAndSettle();

      expect(find.text('Signed in: sign out'), findsOneWidget);
      expect(find.byType(LoginScreen), findsNothing);

      await tester.tap(find.text('Signed in: sign out'));
      await tester.pumpAndSettle();

      expect(find.byType(LoginScreen), findsOneWidget);
      expect(await storedJwt(), isNull);
      expect(
        await const FlutterSecureStorage().read(key: 'other_app_value'),
        'kept',
      );
      expect(backend.requests, isEmpty);
    },
  );
}
