<?php

namespace Tests\Feature;

use App\Services\DocumentText;
use Tests\TestCase;

/** OCR (Tesseract) reads a scanned letter or a photo, so endorsement letters and agreements without typed text still work. */
class DocumentTextOcrTest extends TestCase
{
    private function picture(array $lines): string
    {
        $image = imagecreatetruecolor(420, 20 + 22 * count($lines));
        imagefill($image, 0, 0, imagecolorallocate($image, 255, 255, 255));
        $ink = imagecolorallocate($image, 0, 0, 0);
        foreach ($lines as $i => $line) {
            imagestring($image, 5, 10, 10 + 22 * $i, $line, $ink);
        }
        $big = imagescale($image, 1680, -1, IMG_NEAREST_NEIGHBOUR);
        $path = tempnam(sys_get_temp_dir(), 'ocr').'.png';
        imagepng($big, $path);

        return $path;
    }

    public function test_a_photo_of_a_letter_is_read_with_ocr(): void
    {
        if (trim((string) shell_exec('command -v tesseract')) === '') {
            $this->markTestSkipped('Tesseract is not installed on this machine.');
        }
        $path = $this->picture(['ENDORSEMENT LETTER', 'Rhea Palomo  Juan Dagatan']);
        try {
            $text = DocumentText::read($path, 'image/png');
        } finally {
            @unlink($path);
        }
        $this->assertStringContainsString('ENDORSEMENT LETTER', $text);
        $this->assertStringContainsString('Rhea Palomo', $text);
        $this->assertStringContainsString('Juan Dagatan', $text);
    }

    public function test_a_file_that_is_not_a_pdf_or_picture_gives_no_text(): void
    {
        $path = tempnam(sys_get_temp_dir(), 'doc');
        file_put_contents($path, 'not a document');
        try {
            $this->assertSame('', DocumentText::read($path, 'text/plain'));
        } finally {
            @unlink($path);
        }
    }
}
