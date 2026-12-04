<?php

namespace Tests\Unit;

use App\Services\CoordinatorExcelImport;
use PHPUnit\Framework\TestCase;

class ImportSameNameTest extends TestCase
{
    public function test_a_middle_initial_matches_the_full_middle_name(): void
    {
        $this->assertTrue(CoordinatorExcelImport::sameName('Noel Andrew S. Zafra', 'Noel Andrew Sui Zafra'));
        $this->assertTrue(CoordinatorExcelImport::sameName('Patricia Mae L. Abrenica', 'patricia mae larica abrenica'));
        $this->assertFalse(CoordinatorExcelImport::sameName('Noel Andrew T. Zafra', 'Noel Andrew Sui Zafra'));
        $this->assertFalse(CoordinatorExcelImport::sameName('Noel Zafra', 'Noel Andrew Sui Zafra'));
        $this->assertFalse(CoordinatorExcelImport::sameName('Maria S. Cruz', 'Mario S. Cruz'));
    }
}
