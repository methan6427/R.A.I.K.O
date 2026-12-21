import 'package:flutter/material.dart';
import 'package:raiko_client/raiko_client.dart';

import 'src/app.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final (:identity, :settings) = await loadRaiko();
  runApp(RaikoMobileApp(identity: identity, settings: settings));
}
