<?php

namespace App\Http\Requests;

use App\Enums\Permission;
use App\Models\User;
use App\Rules\PhilippinePhone;
use App\Services\PreferredLocations;
use App\Support\PhoneNumber;
use Illuminate\Contracts\Validation\ValidationRule;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Validator;

class UpdateProfileRequest extends FormRequest
{
    /**
     * Determine if the user is authorized to make this request.
     */
    public function authorize(): bool
    {
        return $this->user()?->hasPermission(Permission::ManageOwnProfile) ?? false;
    }

    /**
     * Get the validation rules that apply to the request.
     *
     * @return array<string, ValidationRule|array<mixed>|string>
     */
    public function rules(): array
    {
        return [
            'name' => ['sometimes', 'required', 'string', 'max:255'],
            'contact_number' => ['sometimes', 'nullable', 'string', 'max:20', PhilippinePhone::mobile(),
                // One personal number per account.
                Rule::unique('user_profiles', 'contact_number')->ignore($this->user()?->id, 'user_id')
                    // Test and real accounts are separate worlds: only accounts of the same world count.
                    ->where(fn ($q) => $q->whereIn('user_id', User::select('id')->where('is_synthetic', (bool) $this->user()?->is_synthetic)))],
            'address' => ['sometimes', 'nullable', 'string', 'max:255'],
            'bio' => ['sometimes', 'nullable', 'string', 'max:2000'],
            'preferred_internship_location' => ['sometimes', 'nullable', 'string', 'max:255'],
            'preferred_distance_km' => ['sometimes', 'nullable', 'integer', 'in:5,10,20'],
            'preferred_cities' => ['sometimes', 'nullable', 'array', 'max:3'],
            'preferred_cities.*' => ['string', 'max:120', 'distinct'],
            'knowledge_areas' => ['sometimes', 'nullable', 'string', 'max:2000'],
            'latitude' => ['sometimes', 'nullable', 'numeric', 'between:-90,90'],
            'longitude' => ['sometimes', 'nullable', 'numeric', 'between:-180,180'],
            'notify_email' => ['sometimes', 'required', 'boolean'],
            'notify_digest' => ['sometimes', 'required', 'boolean'],
            'user_id' => ['prohibited'],
            'role' => ['prohibited'],
            'status' => ['prohibited'],
            'email' => ['prohibited'],
            'student_number' => ['prohibited'],
            'program_term_id' => ['prohibited'],
            'required_minutes' => ['prohibited'],
            'avatar_disk' => ['prohibited'],
            'avatar_path' => ['prohibited'],
        ];
    }

    public function messages(): array
    {
        return [
            'contact_number.unique' => 'This mobile number is already used by another account. Enter your own number, or ask your coordinator if you share a phone.',
            'contact_number.max' => PhoneNumber::MOBILE_MESSAGE,
        ];
    }

    /**
     * Philippine mobile numbers are stored as 09XXXXXXXXX. Spaces, dashes and brackets are ignored, and
     * +63 9…, 63 9… and 9XXXXXXXXX (10 digits) are written as 09…. Anything else, including letters, is rejected.
     */
    /**
     * Only formatting is tidied (spaces, dashes, brackets, +63 written as 0); digits are never changed.
     * The form shows the tidied number before saving, so nothing changes without the user seeing it.
     */
    protected function prepareForValidation(): void
    {
        if ($this->has('contact_number')) {
            $this->merge(['contact_number' => PhoneNumber::normalize($this->input('contact_number'))]);
        }
    }

    public function after(): array
    {
        return [function (Validator $validator): void {
            // Preferred places must be listed choices (or places the student already saved, if a host has since closed).
            if (is_array($this->input('preferred_cities'))) {
                $user = $this->user();
                $allowed = [...PreferredLocations::for($user->student), ...($user->profile?->preferred_cities ?? [])];
                foreach ($this->input('preferred_cities') as $city) {
                    if (is_string($city) && ! in_array($city, $allowed, true)) {
                        $validator->errors()->add('preferred_cities', "Choose places from the list ({$city} is not one of them).");
                    }
                }
            }
            if ($this->exists('latitude') || $this->exists('longitude')) {
                if (! $this->exists('latitude') || ! $this->exists('longitude')
                    || (($this->input('latitude') === null) !== ($this->input('longitude') === null))) {
                    $validator->errors()->add('latitude', 'Provide both coordinates, or clear both together.');
                }
            }
        }];
    }
}
