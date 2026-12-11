<?php

namespace App\Notifications;

use Illuminate\Bus\Queueable;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/** Final placement list: in the portal and by e-mail. */
class PlacementListNotification extends Notification
{
    use Queueable;

    public function __construct(public string $title, public string $body, public string $url) {}

    public function via(object $notifiable): array
    {
        return ['database', 'mail'];
    }

    public function toDatabase(object $notifiable): array
    {
        return ['title' => $this->title, 'body' => $this->body, 'url' => $this->url];
    }

    public function toMail(object $notifiable): MailMessage
    {
        return (new MailMessage)->subject($this->title)->greeting('Good day.')->line($this->body)
            ->action('Open InternMatch', rtrim((string) config('app.url'), '/').$this->url);
    }
}
