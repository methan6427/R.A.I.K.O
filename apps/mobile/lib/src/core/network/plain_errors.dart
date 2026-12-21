import 'dart:async';
import 'dart:io';

import 'package:http/http.dart' as http;

/// An HTTP answer that was not a success, as the RAIKO server sent it.
class RaikoHttpException implements Exception {
  const RaikoHttpException(
    this.statusCode, {
    this.serverMessage,
    this.retryAfter,
  });

  final int statusCode;

  /// The server's own `error` (or `message`), already in plain words.
  final String? serverMessage;

  /// From the Retry-After header of a 429.
  final Duration? retryAfter;

  @override
  String toString() => plainError(this);
}

const unreachableServer =
    "Can't reach the RAIKO server. Check the server address in Settings and "
    'that the phone and the server are on the same network.';
const notSignedIn =
    "The server didn't accept your sign-in. Sign in again, or check the token "
    'in Settings.';
const serverFailed =
    'Something went wrong on the RAIKO server. Try again in a moment.';
const tooSlow = 'The RAIKO server took too long to answer. Try again.';
const unreadableReply =
    "The server sent a reply the app can't read. The app and the server may "
    'be different versions.';

/// "Try again in 40 seconds." / "Try again in 2 minutes." / "Try again later."
String retryIn(Duration? wait) {
  if (wait == null || wait <= Duration.zero) return 'Try again later.';
  final seconds = (wait.inMilliseconds / 1000).ceil();
  if (seconds < 60) {
    return 'Try again in $seconds ${seconds == 1 ? 'second' : 'seconds'}.';
  }
  final minutes = (seconds / 60).ceil();
  return 'Try again in $minutes ${minutes == 1 ? 'minute' : 'minutes'}.';
}

/// Retry-After as seconds (what RAIKO sends) or as an HTTP date.
Duration? parseRetryAfter(String? header, {DateTime? now}) {
  if (header == null || header.trim().isEmpty) return null;
  final seconds = int.tryParse(header.trim());
  if (seconds != null) return Duration(seconds: seconds);
  try {
    return HttpDate.parse(header).difference(now ?? DateTime.now());
  } on FormatException {
    return null;
  } on HttpException {
    return null;
  }
}

/// Any failure from talking to the server, as one sentence for the person
/// using the app. The technical detail belongs in the logs, not here.
String plainError(Object error) {
  if (error is RaikoHttpException) {
    final server = error.serverMessage?.trim();
    switch (error.statusCode) {
      case 401:
        return notSignedIn;
      case 429:
        return 'Too many requests. ${retryIn(error.retryAfter)}';
    }
    if (error.statusCode >= 500) return serverFailed;
    if (server != null && server.isNotEmpty) return server;
    if (error.statusCode == 403) {
      return "This account isn't allowed to do that.";
    }
    if (error.statusCode == 404) {
      return "The server doesn't have that. The app and the server may be "
          'different versions.';
    }
    return 'The server refused the request (HTTP ${error.statusCode}).';
  }
  if (error is TimeoutException) return tooSlow;
  if (error is WebSocketException) {
    // A refused upgrade: most often a token or sign-in the server rejects.
    return "The server didn't accept the connection. Sign in again, or check "
        'the token in Settings.';
  }
  if (error is SocketException ||
      error is HandshakeException ||
      error is HttpException ||
      error is http.ClientException) {
    return unreachableServer;
  }
  if (error is FormatException) return unreadableReply;
  // Raised by the app itself with a message already meant for the user.
  if (error is StateError) return error.message;
  if (error is ArgumentError) {
    return "The server address in Settings isn't valid.";
  }
  return 'Something went wrong. Try again.';
}
