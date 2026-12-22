import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;

import 'pdf_editor_view.dart';

/// flutter run --dart-define=PDF_URL='https://...' \
///   --dart-define=PDF_SERVICE_URL=https://YOUR-CDN/v1/mobile.html
const _pageUrl = String.fromEnvironment(
  'PDF_SERVICE_URL',
  defaultValue: 'http://localhost:4173/v1/mobile.html',
);

/// The document to edit, e.g. a presigned S3 URL. A real app asks its server for one each time,
/// because they expire.
const _pdfUrl = String.fromEnvironment('PDF_URL');

String get _fileName {
  final segments = Uri.parse(_pdfUrl).pathSegments;
  return segments.isEmpty || segments.last.isEmpty ? 'document.pdf' : segments.last;
}

void main() => runApp(const MaterialApp(home: DocumentScreen()));

class DocumentScreen extends StatefulWidget {
  const DocumentScreen({super.key});

  @override
  State<DocumentScreen> createState() => _DocumentScreenState();
}

class _DocumentScreenState extends State<DocumentScreen> {
  /// The last saved file. Stands in for your server.
  Uint8List? _stored;
  bool _loading = false;

  Future<Uint8List?> _download() async {
    setState(() => _loading = true);
    String problem;
    try {
      final response = await http.get(Uri.parse(_pdfUrl));
      if (response.statusCode == 200) return response.bodyBytes;
      problem = 'HTTP ${response.statusCode}';
    } on Exception catch (error) {
      // Only the type: the message can contain the URL, and signed URLs carry secrets.
      problem = '${error.runtimeType}';
    } finally {
      if (mounted) setState(() => _loading = false);
    }
    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('โหลดไฟล์ไม่สำเร็จ ($problem)')),
      );
    }
    return null;
  }

  Future<void> _edit() async {
    final bytes = _stored ?? await _download();
    if (bytes == null) return;
    if (!mounted) return;
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => EditorScreen(
          bytes: bytes,
          // In a real app: upload, and throw if the server did not accept it.
          onSave: (name, bytes) async => setState(() => _stored = bytes),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final stored = _stored;
    return Scaffold(
      appBar: AppBar(title: const Text('เอกสาร')),
      body: _pdfUrl.isEmpty
          ? const Center(child: Text('ยังไม่ได้กำหนดไฟล์ ให้รันด้วย --dart-define=PDF_URL=...'))
          : ListTile(
              leading: const Icon(Icons.picture_as_pdf),
              title: Text(_fileName),
              subtitle: Text(
                _loading
                    ? 'กำลังโหลด...'
                    : stored == null
                    ? 'ยังไม่ได้แก้ไข'
                    : 'บันทึกแล้ว ${(stored.length / 1024).round()} KB',
              ),
              onTap: _loading ? null : _edit,
            ),
    );
  }
}

class EditorScreen extends StatefulWidget {
  const EditorScreen({super.key, required this.bytes, required this.onSave});

  final Uint8List bytes;
  final Future<void> Function(String name, Uint8List bytes) onSave;

  @override
  State<EditorScreen> createState() => _EditorScreenState();
}

class _EditorScreenState extends State<EditorScreen> {
  bool _dirty = false;
  String? _fatal;

  Future<void> _confirmLeave() async {
    final leave = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('มีงานที่ยังไม่ได้บันทึก'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('ออกโดยไม่บันทึก'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('แก้ไขต่อ'),
          ),
        ],
      ),
    );
    if ((leave ?? false) && mounted) Navigator.pop(context);
  }

  @override
  Widget build(BuildContext context) {
    final fatal = _fatal;
    return PopScope(
      canPop: !_dirty,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _confirmLeave();
      },
      child: Scaffold(
        appBar: AppBar(title: const Text('แก้ไขเอกสาร')),
        body: SafeArea(
          child: fatal != null
              ? Center(child: Text('เปิดตัวแก้ไขไม่สำเร็จ\n$fatal', textAlign: TextAlign.center))
              : PdfEditorView(
                  pageUrl: Uri.parse(_pageUrl),
                  bytes: widget.bytes,
                  fileName: _fileName,
                  onSave: widget.onSave,
                  onDirtyChanged: (dirty) => setState(() => _dirty = dirty),
                  onError: (message, {required fatal}) {
                    debugPrint('pdf-service: $message');
                    if (fatal) setState(() => _fatal = message);
                  },
                ),
        ),
      ),
    );
  }
}
