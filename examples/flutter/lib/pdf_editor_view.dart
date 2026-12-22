import 'dart:convert';
import 'dart:math';
import 'dart:typed_data';

import 'package:file_selector/file_selector.dart';
import 'package:flutter/widgets.dart';
import 'package:webview_flutter/webview_flutter.dart';
import 'package:webview_flutter_android/webview_flutter_android.dart';

/// The pdf-service editor. Give it a bounded size, e.g. as the body of a Scaffold.
///
/// The PDF goes in as [bytes] and comes back through [onSave]. Download and upload it with your
/// own HTTP client: tokens never enter the WebView, and the server needs no CORS.
class PdfEditorView extends StatefulWidget {
  const PdfEditorView({
    super.key,
    required this.pageUrl,
    required this.bytes,
    required this.onSave,
    this.fileName = 'document.pdf',
    this.locale = 'th',
    this.readOnly = false,
    this.features,
    this.theme,
    this.onDirtyChanged,
    this.onError,
  });

  /// `https://YOUR-CDN/v1/mobile.html`
  final Uri pageUrl;

  /// Read once. To show another document, give the widget a new [key].
  final Uint8List bytes;

  /// Throw if storing the file fails: the editor tells the user and keeps the work.
  final Future<void> Function(String name, Uint8List bytes) onSave;

  final String fileName;

  /// `th` or `en`.
  final String locale;
  final bool readOnly;

  /// Any of: merge, pages, text, signature, image, highlight. Default: all of them.
  final List<String>? features;

  /// Same keys as `Theme` in pdf-service.d.ts, e.g. `{'primary': '#7a2e8e'}`.
  final Map<String, String>? theme;

  final ValueChanged<bool>? onDirtyChanged;

  /// [fatal] means that there is no working editor on screen.
  final void Function(String message, {required bool fatal})? onError;

  @override
  State<PdfEditorView> createState() => _PdfEditorViewState();
}

class _PdfEditorViewState extends State<PdfEditorView> {
  /// Divisible by 3, so that the base64 pieces have no padding in the middle.
  static const _chunk = 768 * 1024;

  late final WebViewController _web;
  bool _dirty = false;
  String _saveName = '';
  BytesBuilder _saved = BytesBuilder(copy: false);

  @override
  void initState() {
    super.initState();
    _web = WebViewController();
    _setUp();
  }

  Future<void> _setUp() async {
    await _web.setJavaScriptMode(JavaScriptMode.unrestricted);
    await _web.setNavigationDelegate(
      NavigationDelegate(
        // Any page opened here could read the document, so only the editor may be.
        onNavigationRequest: (request) {
          final isEditor = Uri.tryParse(request.url)?.removeFragment() == widget.pageUrl;
          return isEditor ? NavigationDecision.navigate : NavigationDecision.prevent;
        },
        onWebResourceError: (error) {
          if (error.errorType == WebResourceErrorType.webContentProcessTerminated) {
            // iOS stops the page when memory runs out. Reloading sends `ready` again.
            _reportError('The editor ran out of memory and was restarted', fatal: false);
            _web.reload();
          } else if (error.isForMainFrame ?? false) {
            _reportError(error.description, fatal: true);
          }
        },
      ),
    );
    await _web.addJavaScriptChannel(
      'PDFServiceApp',
      onMessageReceived: (message) => _onMessage(message.message),
    );
    final platform = _web.platform;
    if (platform is AndroidWebViewController) {
      // Android WebViews ignore file inputs unless the app shows the picker. iOS has its own.
      await platform.setOnShowFileSelector(_pickFiles);
    }
    await _web.loadRequest(widget.pageUrl);
  }

  void _onMessage(String json) {
    if (!mounted) return;
    final message = jsonDecode(json) as Map<String, dynamic>;
    switch (message['type']) {
      case 'ready':
        _setDirty(false);
        _open();
      case 'change':
        _setDirty(message['dirty'] as bool);
      case 'saveStart':
        _saveName = message['name'] as String;
        _saved = BytesBuilder(copy: false);
      case 'saveChunk':
        _saved.add(base64Decode(message['data'] as String));
      case 'saveEnd':
        _finishSave(message['id'] as int);
      case 'error':
        _reportError(message['message'] as String, fatal: message['fatal'] as bool);
    }
  }

  Future<void> _open() async {
    final bytes = widget.bytes;
    for (var at = 0; at < bytes.length; at += _chunk) {
      final piece = Uint8List.sublistView(bytes, at, min(at + _chunk, bytes.length));
      await _web.runJavaScript('PDFMobile.write("${base64Encode(piece)}")');
      if (!mounted) return;
    }
    final options = jsonEncode({
      'fileName': widget.fileName,
      'locale': widget.locale,
      'readOnly': widget.readOnly,
      if (widget.features != null) 'features': widget.features,
      if (widget.theme != null) 'theme': widget.theme,
    });
    await _web.runJavaScript('PDFMobile.open($options)');
  }

  Future<void> _finishSave(int id) async {
    String? problem;
    try {
      await widget.onSave(_saveName, _saved.takeBytes());
    } catch (error) {
      problem = '$error';
    }
    if (!mounted) return;
    await _web.runJavaScript('PDFMobile.saveDone($id, ${jsonEncode(problem)})');
  }

  Future<List<String>> _pickFiles(FileSelectorParams params) async {
    final types = params.acceptTypes.where((type) => type.isNotEmpty);
    final group = XTypeGroup(
      mimeTypes: types.where((type) => type.contains('/')).toList(),
      extensions: types.where((type) => type.startsWith('.')).toList(),
    );
    final List<XFile> files;
    if (params.mode == FileSelectorMode.openMultiple) {
      files = await openFiles(acceptedTypeGroups: [group]);
    } else {
      final file = await openFile(acceptedTypeGroups: [group]);
      files = [if (file != null) file];
    }
    return [for (final file in files) Uri.file(file.path).toString()];
  }

  void _setDirty(bool dirty) {
    if (dirty == _dirty) return;
    _dirty = dirty;
    widget.onDirtyChanged?.call(dirty);
  }

  void _reportError(String message, {required bool fatal}) {
    if (mounted) widget.onError?.call(message, fatal: fatal);
  }

  @override
  Widget build(BuildContext context) => WebViewWidget(controller: _web);
}
