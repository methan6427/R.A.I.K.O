import 'dart:io';

import 'package:flutter/material.dart';
import 'package:raiko_client/raiko_client.dart';

import 'src/app.dart';
import 'src/old_settings.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  removeOldSettings(Platform.environment['APPDATA']);
  final (:identity, :settings) = await loadRaiko();
  runApp(RaikoDesktopApp(identity: identity, settings: settings));
}
