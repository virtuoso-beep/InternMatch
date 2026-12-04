<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * The two official University of Mindanao practicum evaluation forms (Academic Affairs Office), worded exactly
 * as printed on the forms:
 *
 * - F-13050-010 Rev. #5 (effective February 5, 2025): Individual Practicum Evaluation. The HTE supervisor rates
 *   the intern. Section I lists the career-specific tasks of that company with their hours; the tasks differ per
 *   company, so it is one rating (the tasks and hours are written in its note), weighted 7 like the printed seven
 *   task lines, so the overall rating is the plain mean of all items as on the form.
 * - F-13050-026 Rev. #5 (effective July 23, 2021): Host Training Establishment (HTE) Evaluation, by students and
 *   the coordinator.
 *
 * Both use the forms' 1 to 5 scale. Idempotent: an existing form is left as it is.
 */
return new class extends Migration
{
    private const STUDENT_FORM = [
        'code' => 'F-13050-010', 'version' => 5, 'name' => 'Individual Practicum Evaluation (F-13050-010, Rev. #5)',
        'criteria' => [
            ['I. Career-Specific Competencies: rating of the tasks listed on the form (write each task and its number of hours in the note)', 7],
            ['II. Professionalism: punctuality, commitment, knowledgeable, skillful, follows instruction, respectful', 1],
            ['II. Job Maturity: positive work disposition, open to suggestions and feedback, exercises self-management', 1],
            ['II. Communication Skills: able to communicate well in formal and vernacular language, proficient written and spoken English; technical writing skills', 1],
            ['II. Productivity: work efficiency and effectiveness, accomplished assigned task, demonstrated satisfactory outputs', 1],
            ['II. Leadership: takes initiative, provides direction in a group', 1],
            ['II. Critical Thinking Skills: Find solutions to complex problems, receptive to new ideas, and draw logical conclusions', 1],
            ['III. Excellence (Galing): Dedication to quality, Pursuit of continuous improvement, Upholding high standards, Demonstrating expertise and skill, Taking responsibility for outcomes', 1],
            ['III. Innovation (Gawa): Creative thinking and problem-solving, Flexibility and adaptability, Visionary and future-oriented approach, Willingness to explore new ideas, Open to diverse perspectives.', 1],
            ['III. Gana (Teamwork): Strong Collaboration, Clear and effective communication, Fostering mutual trust and respect, Shared accountability, Harnessing the collective strengths of the group', 1],
            ["III. Honesty and Integrity (Gawi): Commitment to transparency, Acting ethically, Being trustworthy and dependable, Consistency in actions and decisions, Owning and taking responsibility for one's actions", 1],
        ],
    ];

    private const HTE_FORM = [
        'code' => 'F-13050-026', 'version' => 5, 'name' => 'Host Training Establishment (HTE) Evaluation (F-13050-026, Rev. #5)',
        'criteria' => [
            'The Supervisor 1. conducts orientation with the student trainees',
            'The Supervisor 2. is approachable',
            'The Supervisor 3. is skillful in all areas in the department',
            'The Supervisor 4. answers questions/clarifications clearly and direct to the point',
            'The Supervisor 5. is fair in dealing student-trainees',
            'The Supervisor 6. shows willingness and interest in teaching student-trainees',
            'The Supervisor 7. schedules meetings with student trainees regularly',
            'The Supervisor 8. gives clear instructions',
            'Facilities 1. have the complete equipment/facilities needed for the acquisition of specific skills',
            'Facilities 2. are open for student trainees to use',
            'Facilities 3. are all operational/functional',
            'Facilities 4. are free from pollution',
            'Facilities 5. have good ventilation',
            'Facilities 6. have good lighting',
            'Facilities 7. have updated work manuals accessible to students-trainees',
            'Facilities 8. instructions are posted in conspicuous places in the halls/rooms',
            'The Company 1. has satisfactorily transferred the skills to the student trainees',
            'The Company 2. takes care of the welfare of the student trainees',
            'The Company 3. assigns specific supervisor for the student trainees',
            'The Company 4. in general, has satisfactorily improved the competencies/skills the student trainees need',
            'The Company 5. staff are friendly and appropriate',
            'The Company 6. the company promotes and demonstrates the same university core values - Excellence; Honesty and Integrity; Innovation; Teamwork',
        ],
    ];

    public function up(): void
    {
        $now = now();
        foreach ([self::STUDENT_FORM, self::HTE_FORM] as $form) {
            if (DB::table('evaluation_rubrics')->where('code', $form['code'])->exists()) {
                continue;
            }
            $id = DB::table('evaluation_rubrics')->insertGetId(['code' => $form['code'], 'version' => $form['version'], 'name' => $form['name'],
                'is_active' => true, 'is_synthetic' => false, 'created_at' => $now, 'updated_at' => $now]);
            foreach ($form['criteria'] as $order => $criterion) {
                [$name, $weight] = is_array($criterion) ? $criterion : [$criterion, 1];
                DB::table('evaluation_criteria')->insert(['evaluation_rubric_id' => $id, 'name' => $name, 'max_score' => 5, 'weight' => $weight,
                    'sort_order' => $order, 'created_at' => $now, 'updated_at' => $now]);
            }
        }
        // BS Accountancy supervisors evaluate with the official form from now on (earlier evaluations keep theirs).
        $official = DB::table('evaluation_rubrics')->where('code', self::STUDENT_FORM['code'])->value('id');
        DB::table('programs')->where('code', 'BSA')->update(['evaluation_rubric_id' => $official]);
    }

    public function down(): void
    {
        // Forms that were used by an evaluation are kept; unused ones are removed.
        foreach ([self::STUDENT_FORM['code'], self::HTE_FORM['code']] as $code) {
            $id = DB::table('evaluation_rubrics')->where('code', $code)->value('id');
            if ($id && ! DB::table('evaluations')->where('evaluation_rubric_id', $id)->exists()) {
                foreach (DB::table('programs')->where('evaluation_rubric_id', $id)->pluck('id') as $program) {
                    // Back to the program's own latest rubric, if it had one.
                    $previous = DB::table('evaluation_rubrics')->where('code', 'PROGRAM-'.$program)->orderByDesc('version')->value('id');
                    DB::table('programs')->where('id', $program)->update(['evaluation_rubric_id' => $previous]);
                }
                DB::table('evaluation_criteria')->where('evaluation_rubric_id', $id)->delete();
                DB::table('evaluation_rubrics')->where('id', $id)->delete();
            }
        }
    }
};
