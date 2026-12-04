<?php

namespace App\Services;

use Smalot\PdfParser\Parser;
use Symfony\Component\Process\Process;
use Throwable;

/**
 * The text of an uploaded letter or agreement. A PDF made on a computer is read directly; a scanned PDF or a photo
 * (JPG/PNG) has no text, so it is read with OCR (pdftoppm turns pages into pictures, tesseract reads them). At most
 * the first 10 pages are read. Returns '' when nothing can be read; never throws.
 */
class DocumentText
{
    private const MAX_PAGES = 10;

    public static function read(string $path, ?string $mime): string
    {
        $isPdf = $mime === 'application/pdf';
        if ($isPdf) {
            try {
                $text = (new Parser)->parseFile($path)->getText();
                if (mb_strlen(preg_replace('/\s+/u', '', $text)) >= 40) {
                    return $text;
                }
            } catch (Throwable) {
                // fall through to OCR
            }
        }
        if (! $isPdf && ! in_array($mime, ['image/jpeg', 'image/png'], true)) {
            return '';
        }

        return self::ocr($path, $isPdf);
    }

    /** A cleaner copy of a blurry picture: enlarged when small, grey, more contrast, sharpened. Null if it cannot be made. */
    private static function cleaned(string $image, string $target): ?string
    {
        try {
            $data = @file_get_contents($image);
            $picture = $data !== false ? @imagecreatefromstring($data) : false;
            if (! $picture) {
                return null;
            }
            $width = imagesx($picture);
            if ($width < 2400) {
                $bigger = imagescale($picture, $width * 2, -1, IMG_BICUBIC);
                if ($bigger) {
                    imagedestroy($picture);
                    $picture = $bigger;
                }
            }
            imagefilter($picture, IMG_FILTER_GRAYSCALE);
            imagefilter($picture, IMG_FILTER_CONTRAST, -35);
            imageconvolution($picture, [[0, -1, 0], [-1, 5, -1], [0, -1, 0]], 1, 0);
            $saved = imagepng($picture, $target);
            imagedestroy($picture);

            return $saved ? $target : null;
        } catch (Throwable) {
            return null;
        }
    }

    private static function ocr(string $path, bool $isPdf): string
    {
        $dir = sys_get_temp_dir().'/ocr_'.bin2hex(random_bytes(6));
        @mkdir($dir);
        try {
            $images = [$path];
            if ($isPdf) {
                $render = new Process(['pdftoppm', '-r', '300', '-gray', '-png', '-l', (string) self::MAX_PAGES, $path, $dir.'/page']);
                $render->setTimeout(90)->run();
                $images = glob($dir.'/page*.png') ?: [];
                sort($images, SORT_NATURAL);
            }
            $text = '';
            foreach ($images as $i => $image) {
                // Read the page as it is, and again cleaned up (bigger, grey, sharper, more contrast) for blurry
                // scans and photos; both readings are used.
                foreach (array_filter([$image, self::cleaned($image, $dir.'/clean'.$i.'.png')]) as $picture) {
                    $read = new Process(['tesseract', $picture, 'stdout', '-l', 'eng', '--psm', '3']);
                    $read->setTimeout(60)->run();
                    if ($read->isSuccessful()) {
                        $text .= $read->getOutput()."\n";
                    }
                }
            }

            return $text;
        } catch (Throwable $error) {
            report($error);

            return '';
        } finally {
            foreach (glob($dir.'/*') ?: [] as $file) {
                @unlink($file);
            }
            @rmdir($dir);
        }
    }
}
