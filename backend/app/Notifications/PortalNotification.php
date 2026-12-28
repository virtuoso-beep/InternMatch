<?php

namespace App\Notifications;

use Illuminate\Notifications\Notification;

class PortalNotification extends Notification
{
    /**
     * @param  array<string, scalar>  $meta  extra keys stored with the notification (e.g. for de-duplication)
     * @param  bool  $test  true when it is about test data: it is then stored as test and never shown in real mode
     */
    public function __construct(public string $title, public string $body, public array $meta = [], public bool $test = false) {}

    public function via(object $notifiable): array
    {
        return ['database'];
    }

    public function toDatabase(object $notifiable): array
    {
        return ['title' => $this->title, 'body' => $this->body, ...$this->meta];
    }
}
