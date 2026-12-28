<?php

namespace App\Console\Commands;

use App\Services\RecommendationLearning;
use Illuminate\Console\Command;

/**
 * Same action as the administrator's "Update recommendations" button (spec §9): check the 30/30 rule, train
 * and evaluate, and install the model only if it passes. The run is recorded either way.
 */
class RetrainRecommendations extends Command
{
    protected $signature = 'ml:retrain {--test-data : Train on the flagged synthetic labels instead of real data (needs ML_ALLOW_SYNTHETIC_MODEL=1)}
        {--if-new-judgments : Only when there are enough coordinator judgments and some are newer than the last training; checks the station rotation model (BSCRIM) too}
        {--rotation : Only the separate model of the station rotation programs (BSCRIM), from coordinator judgments}';

    protected $description = 'Update recommendations from the final placement list or coordinator judgments, as set in config/matching.php (installs the model only if it passes)';

    public function handle(RecommendationLearning $learning): int
    {
        $testData = (bool) $this->option('test-data');
        if ($testData && ! RecommendationLearning::testModeAllowed()) {
            $this->error('Test data can be used only when learning from test data is switched on (ML_ALLOW_SYNTHETIC_MODEL=1).');

            return self::INVALID;
        }
        $rotation = (bool) $this->option('rotation');
        if ($testData && $rotation) {
            $this->error('The rotation model learns from real judgments only.');

            return self::INVALID;
        }
        if ($this->option('if-new-judgments')) {
            $due = array_filter([false, true], fn (bool $group) => ($group || ! $rotation) && $learning->hasNewJudgments($group));
            if ($due === []) {
                $this->line('No update needed.');
            }

            return array_reduce($due, fn (int $code, bool $group) => max($code, $this->train($learning, false, $group)), self::SUCCESS);
        }

        return $this->train($learning, $testData, $rotation);
    }

    private function train(RecommendationLearning $learning, bool $testData, bool $rotation): int
    {
        if ($testData) {
            $coverage = $learning->testDataCoverage();
            $this->line("Test data: {$coverage['used']} of {$coverage['labelled']} labelled records can be scored with the system's own similarity and distance; {$coverage['skipped']} skipped (refused for agreement or slots, replaced by a newer judgment, or the opportunity cannot be scored).");
        }
        $run = $learning->run(null, 'command', $testData, $rotation);
        $this->line(($rotation ? 'Station rotation programs, coordinator judgments' : ($testData ? 'Test data' : ($run->label_source === 'final_list' ? 'Final placement list' : 'Coordinator judgments'))).": suitable {$run->suitable}, not suitable {$run->not_suitable}, uncertain {$run->uncertain}.");
        $this->line(match ($run->result) {
            'updated' => 'Recommendations updated.',
            'not_enough_data' => 'Recommendations were not updated: there are not enough '.($run->label_source === 'final_list' ? 'placements' : 'judgments').' yet.',
            'not_reliable' => 'Recommendations were not updated: the test showed they would not be reliable enough yet.',
            default => 'Recommendations were not updated: the update could not run.',
        });
        if ($run->reason) {
            $this->line('Reason: '.$run->reason);
        }

        return $run->result === 'failed' ? self::FAILURE : self::SUCCESS;
    }
}
