import 'package:flutter_test/flutter_test.dart';
import 'package:raiko_mobile/src/core/voice/raiko_intent_parser.dart';

void main() {
  group('[SP03-C01] the intent parser can be torn down at any time', () {
    test('dispose before initialize does not throw', () async {
      final parser = RaikoIntentParser();
      await expectLater(parser.dispose(), completes);
    });

    test('dispose twice after initialize does not throw', () async {
      final parser = RaikoIntentParser();
      await parser.initialize('http://localhost:8080', 'token');
      await parser.dispose();
      await expectLater(parser.dispose(), completes);
    });

    test('parse before initialize fails with a clear error', () async {
      final parser = RaikoIntentParser();
      await expectLater(
        parser.parse('turn off the pc', const ['pc'], 'Adam'),
        throwsA(
          isA<Exception>().having(
            (e) => e.toString(),
            'message',
            contains('initialize() was not called'),
          ),
        ),
      );
    });
  });
}
