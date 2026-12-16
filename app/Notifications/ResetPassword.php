<?php

namespace App\Notifications;

use Illuminate\Auth\Notifications\ResetPassword as BaseResetPassword;
use Illuminate\Notifications\Messages\MailMessage;

/**
 * The email with the link to choose a new password, which opens the web app.
 *
 * It leaves out the account's name: anyone can sign up with someone else's
 * email and any name, and that text must not reach them in Montana's emails.
 */
class ResetPassword extends BaseResetPassword
{
    /**
     * @param  string  $url
     */
    protected function buildMailMessage($url): MailMessage
    {
        $minutes = config('auth.passwords.'.config('auth.defaults.passwords').'.expire');

        return (new MailMessage)
            ->subject('Cambia tu contraseña de Montana')
            ->greeting('Hola:')
            ->line('Recibimos una solicitud para cambiar la contraseña de tu cuenta.')
            ->action('Cambiar contraseña', $url)
            ->line("El enlace funciona una sola vez y vence en {$minutes} minutos.")
            ->line('Si no fuiste tú, ignora este correo: tu contraseña sigue siendo la misma.')
            ->salutation('Montana');
    }

    /**
     * Built from APP_URL, never from the request: its Host header is up to
     * whoever sends it, who could have the link lead to their own site. The
     * token goes after the #, which browsers don't send to any server, so it
     * stays out of logs.
     *
     * @param  mixed  $notifiable
     */
    protected function resetUrl($notifiable): string
    {
        return rtrim((string) config('app.url'), '/').'/app/password/reset'
            .'#token='.$this->token
            .'&email='.rawurlencode($notifiable->getEmailForPasswordReset());
    }
}
