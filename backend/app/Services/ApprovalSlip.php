<?php

namespace App\Services;

use Dompdf\Dompdf;
use Dompdf\Options;
use Symfony\Component\HttpFoundation\Response;

/**
 * A one-page PDF that records a Dean's approval with their saved signature. Uploaded files (agreements, letters,
 * lists) are not altered; the slip names the approved file and its SHA-256 fingerprint so the two can be matched.
 */
class ApprovalSlip
{
    /** @param array<string, string|null> $rows label => value */
    public static function response(string $title, array $rows, string $signer, ?string $signedAt, ?int $signatureId, bool $synthetic, string $fileName): Response
    {
        $html = view('approvals.slip', [
            'title' => $title, 'rows' => $rows, 'signer' => $signer, 'signedAt' => $signedAt,
            'signature' => Signatures::dataUrl($signatureId),
            'seal' => 'data:image/png;base64,'.base64_encode((string) file_get_contents(public_path('admin-ui/images/brand/umtc-seal-128.png'))),
            'synthetic' => $synthetic,
        ])->render();
        $options = new Options;
        $options->setIsRemoteEnabled(false);
        $options->setIsPhpEnabled(false);
        $options->setIsJavascriptEnabled(false);
        $options->setDefaultFont('DejaVu Sans');
        $dompdf = new Dompdf($options);
        $dompdf->loadHtml($html, 'UTF-8');
        $dompdf->setPaper('A4');
        $dompdf->render();

        return response($dompdf->output(), 200, [
            'Content-Type' => 'application/pdf',
            'Content-Disposition' => 'inline; filename="'.preg_replace('/[^A-Za-z0-9 .,\-]/', '', $fileName).'.pdf"',
            'Cache-Control' => 'private, no-store',
            'X-Content-Type-Options' => 'nosniff',
        ]);
    }
}
