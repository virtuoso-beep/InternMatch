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

    /**
     * For finding names in a letter: a PDF's own text AND the text read from its page pictures, together. Some
     * letters have the letterhead as text but the student list as a picture (or in a font that does not turn back
     * into letters), so the own text alone can miss every name. Photos and scans are read with OCR as usual.
     */
    public static function readForNames(string $path, ?string $mime, ?string $extension = null): string
    {
        if (self::isWord($mime, $extension)) {
            return self::word($path);
        }
        if ($mime !== 'application/pdf') {
            return self::read($path, $mime);
        }
        $own = '';
        try {
            $own = (new Parser)->parseFile($path)->getText();
        } catch (Throwable) {
            // OCR below still reads it
        }

        return trim($own."\n".self::ocr($path, true));
    }

    /** A Word file (.docx). The browser and the server do not always agree on its type, so the extension counts too. */
    public static function isWord(?string $mime, ?string $extension): bool
    {
        return $mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
            || strtolower((string) $extension) === 'docx';
    }

    /**
     * The text of a Word file: its paragraphs and table cells, then the text read from pictures pasted in it
     * (a scanned list pasted into Word). Returns '' when the file cannot be opened.
     */
    private static function word(string $path): string
    {
        $zip = new \ZipArchive;
        if ($zip->open($path) !== true) {
            return '';
        }
        $parts = [];
        $pictures = [];
        $dir = sys_get_temp_dir().'/docx_'.bin2hex(random_bytes(6));
        try {
            for ($i = 0; $i < $zip->numFiles; $i++) {
                $name = (string) $zip->getNameIndex($i);
                if (preg_match('#^word/(document|header\d*|footer\d*)\.xml$#', $name)) {
                    $xml = (string) $zip->getFromIndex($i);
                    // A new paragraph, row or cell starts a new line; tabs and breaks become spaces.
                    $xml = preg_replace(['#</w:p>|</w:tr>#', '#</w:tc>|<w:tab/>|<w:br/>#'], ["\n", ' '], $xml);
                    $parts[$name === 'word/document.xml' ? 0 : count($parts) + 1] = html_entity_decode(strip_tags($xml), ENT_QUOTES | ENT_XML1, 'UTF-8');
                } elseif (preg_match('#^word/media/[^/]+\.(png|jpe?g)$#i', $name) && count($pictures) < self::MAX_PAGES) {
                    @mkdir($dir);
                    $target = $dir.'/'.count($pictures).'.'.strtolower(pathinfo($name, PATHINFO_EXTENSION));
                    if (file_put_contents($target, $zip->getFromIndex($i)) !== false) {
                        $pictures[] = $target;
                    }
                }
            }
            ksort($parts);
            $text = implode("\n", $parts);
            foreach ($pictures as $picture) {
                // Small pictures are logos and signatures, not lists of names.
                $size = @getimagesize($picture);
                if ($size && $size[0] >= 400 && $size[1] >= 200) {
                    $text .= "\n".self::ocr($picture, false);
                }
            }

            return trim($text);
        } catch (Throwable) {
            return trim(implode("\n", $parts));
        } finally {
            $zip->close();
            array_map('unlink', glob($dir.'/*') ?: []);
            @rmdir($dir);
        }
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
                // Read the page as it is (psm 1: finds the layout and turns a sideways or upside-down photo the
                // right way), and again cleaned up (bigger, grey, sharper, more contrast) line by line (psm 4, good
                // for lists and tables of names); both readings are used.
                // A JPG photo cannot be cleaned up here; it is read a second way instead (psm 6: one block of text).
                $cleaned = self::cleaned($image, $dir.'/clean'.$i.'.png');
                $passes = [[$image, '1'], $cleaned !== null ? [$cleaned, '4'] : [$image, '6']];
                foreach (array_filter($passes, fn ($pass) => $pass[0] !== null) as [$picture, $psm]) {
                    $read = new Process(['tesseract', $picture, 'stdout', '-l', 'eng', '--psm', $psm]);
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
