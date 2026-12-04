<?php

namespace App\Models;

use App\Support\PersonName;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Casts\Attribute;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;

/**
 * A received endorsement letter: one letter for a host, program and term, uploaded once by the coordinator,
 * covering the students listed in endorsement_student. Students do not upload it themselves.
 */
#[Fillable(['host_establishment_id', 'program_id', 'academic_term_id', 'document_id', 'received_by', 'received_on', 'uploaded_by'])]
class Endorsement extends Model
{
    /** People's names in title case, when saved and when shown ("rhea palomo omega" -> "Rhea Palomo Omega"). */
    protected function receivedBy(): Attribute
    {
        return Attribute::make(get: fn (?string $value) => PersonName::format($value), set: fn (?string $value) => PersonName::format($value));
    }

    protected function casts(): array
    {
        return ['received_on' => 'date:Y-m-d'];
    }

    /** @return BelongsTo<HostEstablishment, $this> */
    public function hostEstablishment(): BelongsTo
    {
        return $this->belongsTo(HostEstablishment::class);
    }

    /** @return BelongsTo<Program, $this> */
    public function program(): BelongsTo
    {
        return $this->belongsTo(Program::class);
    }

    /** @return BelongsTo<AcademicTerm, $this> */
    public function academicTerm(): BelongsTo
    {
        return $this->belongsTo(AcademicTerm::class);
    }

    /** @return BelongsTo<Document, $this> */
    public function document(): BelongsTo
    {
        return $this->belongsTo(Document::class);
    }

    /** @return BelongsToMany<StudentEnrollment, $this> */
    public function students(): BelongsToMany
    {
        return $this->belongsToMany(StudentEnrollment::class, 'endorsement_student');
    }
}
