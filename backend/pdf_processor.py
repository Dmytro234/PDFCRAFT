import os

try:
    import pikepdf
    PIKEPDF_AVAILABLE = True
except ImportError:
    PIKEPDF_AVAILABLE = False


def merge_pdfs(input_paths, output_path):
    """Merge *input_paths* PDFs (in order) and write the result to *output_path*."""
    if not PIKEPDF_AVAILABLE:
        raise RuntimeError(
            'pikepdf is not installed. Run: pip install pikepdf'
        )

    with pikepdf.Pdf.new() as merged:
        for path in input_paths:
            try:
                with pikepdf.Pdf.open(path) as src:
                    merged.pages.extend(src.pages)
            except pikepdf.PdfError as exc:
                raise ValueError(
                    f"Cannot read PDF '{os.path.basename(path)}': {exc}"
                ) from exc
        merged.save(output_path)


def split_pdf_into_parts(input_path, max_part_mb, out_dir):
    """Split *input_path* into sequential parts, each targeting no more than
    *max_part_mb*, saved as part_1.pdf, part_2.pdf, ... in *out_dir*.

    Splits by raw page count (estimated from the average bytes/page of the
    whole file), not by any content boundary — this is a purely mechanical
    fallback for when a single output PDF would otherwise be too large.
    Returns the ordered list of part file paths.
    """
    file_size = os.path.getsize(input_path)
    parts = []
    with pikepdf.Pdf.open(input_path) as src:
        total_pages = len(src.pages)
        avg_page_bytes = max(1, file_size // max(1, total_pages))
        pages_per_part = max(1, int(max_part_mb * 1024 * 1024) // avg_page_bytes)

        start = 0
        idx = 1
        while start < total_pages:
            end = min(start + pages_per_part, total_pages)
            part_path = os.path.join(out_dir, f'part_{idx}.pdf')
            with pikepdf.Pdf.new() as dst:
                dst.pages.extend(src.pages[start:end])
                dst.save(part_path)
            parts.append(part_path)
            start = end
            idx += 1
    return parts
