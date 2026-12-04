<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * Additive.
 *
 * 1. requirement_types.coordinator_provided: a requirement the coordinator provides for a group of students
 *    (the endorsement letter). Students do not upload it; their status comes from the endorsements below.
 * 2. endorsements and endorsement_student: one received endorsement letter for a host, program and term, and the
 *    students it covers.
 * 3. The imported BSA row "Resume; Application Letter; Institutional Requirmeents" becomes three requirements
 *    ("Resume", "Application Letter", "Institutional Requirements") in the program template and in each term's
 *    list, with the same settings. The combined type is kept (inactive) and its term row is only removed when no
 *    student has submitted against it, so no history is lost.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('requirement_types', function (Blueprint $table) {
            $table->boolean('coordinator_provided')->default(false)->after('kind');
        });
        DB::table('requirement_types')->whereRaw('LOWER(TRIM(name)) = ?', ['endorsement letter'])->update(['coordinator_provided' => true]);

        Schema::create('endorsements', function (Blueprint $table) {
            $table->id();
            $table->foreignId('host_establishment_id')->constrained()->cascadeOnDelete();
            $table->foreignId('program_id')->constrained();
            $table->foreignId('academic_term_id')->constrained();
            $table->foreignId('document_id')->constrained();
            $table->string('received_by');
            $table->date('received_on');
            $table->foreignId('uploaded_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamps();
            $table->index(['program_id', 'academic_term_id']);
        });
        Schema::create('endorsement_student', function (Blueprint $table) {
            $table->id();
            $table->foreignId('endorsement_id')->constrained()->cascadeOnDelete();
            $table->foreignId('student_enrollment_id')->constrained()->cascadeOnDelete();
            $table->unique(['endorsement_id', 'student_enrollment_id']);
        });

        $this->splitCombinedRequirements();
    }

    /** Split every active document requirement whose name lists several items with ";" (the imported BSA row). */
    private function splitCombinedRequirements(): void
    {
        $fix = ['Requirmeents' => 'Requirements'];
        $combined = DB::table('requirement_types')->where('is_active', true)->where('kind', 'document')->where('name', 'like', '%;%')->get();
        foreach ($combined as $type) {
            $parts = [];
            foreach (array_filter(array_map('trim', explode(';', $type->name))) as $name) {
                $name = strtr($name, $fix);
                $code = Str::limit($type->code.'-'.Str::slug($name), 50, '');
                $existing = DB::table('requirement_types')->where('code', $code)->value('id');
                $parts[] = $existing ?? DB::table('requirement_types')->insertGetId(['code' => $code, 'name' => $name,
                    'description' => 'Split from "'.$type->name.'".', 'kind' => 'document', 'is_active' => true,
                    'coordinator_provided' => false, 'created_at' => now(), 'updated_at' => now()]);
            }
            foreach (DB::table('program_requirement_templates')->where('requirement_type_id', $type->id)->get() as $template) {
                foreach ($parts as $part) {
                    DB::table('program_requirement_templates')->updateOrInsert(['program_id' => $template->program_id, 'requirement_type_id' => $part],
                        ['is_required' => $template->is_required, 'required_before_deployment' => $template->required_before_deployment]);
                }
                DB::table('program_requirement_templates')->where('id', $template->id)->delete();
            }
            foreach (DB::table('program_term_requirements')->where('requirement_type_id', $type->id)->get() as $row) {
                foreach ($parts as $part) {
                    if (! DB::table('program_term_requirements')->where('program_term_id', $row->program_term_id)->where('requirement_type_id', $part)->exists()) {
                        DB::table('program_term_requirements')->insert(['program_term_id' => $row->program_term_id, 'requirement_type_id' => $part,
                            'is_required' => $row->is_required, 'required_before_deployment' => $row->required_before_deployment,
                            'due_at' => $row->due_at, 'scheduled_on' => $row->scheduled_on, 'created_at' => now(), 'updated_at' => now()]);
                    }
                }
                if (! DB::table('requirement_submissions')->where('program_term_requirement_id', $row->id)->exists()) {
                    DB::table('program_term_requirements')->where('id', $row->id)->delete();
                }
            }
            DB::table('requirement_types')->where('id', $type->id)->update(['is_active' => false, 'updated_at' => now()]);
        }
    }

    public function down(): void
    {
        // The split is not reversed automatically (restore from the backup taken before migrating if needed).
        Schema::dropIfExists('endorsement_student');
        Schema::dropIfExists('endorsements');
        Schema::table('requirement_types', function (Blueprint $table) {
            $table->dropColumn('coordinator_provided');
        });
    }
};
