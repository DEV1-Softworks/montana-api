<?php

/*
|--------------------------------------------------------------------------
| Mensajes de validación
|--------------------------------------------------------------------------
|
| The API answers in Spanish (APP_LOCALE=es): these replace Laravel's
| English validation messages, and the app shows them to people as they
| are. Every rule Laravel has must be here, or its message falls back to
| English (tests/Unit/Lang/SpanishValidationTest checks it). Messages say
| "El campo :attribute" so they read right whatever the field's gender.
|
*/

return [

    'accepted' => 'El campo :attribute debe ser aceptado.',
    'accepted_if' => 'El campo :attribute debe ser aceptado cuando :other es :value.',
    'active_url' => 'El campo :attribute debe ser una URL válida.',
    'after' => 'El campo :attribute debe ser una fecha posterior a :date.',
    'after_or_equal' => 'El campo :attribute debe ser una fecha igual o posterior a :date.',
    'alpha' => 'El campo :attribute solo puede contener letras.',
    'alpha_dash' => 'El campo :attribute solo puede contener letras, números, guiones y guiones bajos.',
    'alpha_num' => 'El campo :attribute solo puede contener letras y números.',
    'any_of' => 'El campo :attribute no es válido.',
    'array' => 'El campo :attribute debe ser una lista.',
    'array_keys' => 'El campo :attribute solo puede contener las claves: :values.',
    'ascii' => 'El campo :attribute solo puede contener letras, números y símbolos sin acentos.',
    'base64' => 'El campo :attribute debe estar codificado en Base64.',
    'before' => 'El campo :attribute debe ser una fecha anterior a :date.',
    'before_or_equal' => 'El campo :attribute debe ser una fecha igual o anterior a :date.',
    'between' => [
        'array' => 'El campo :attribute debe tener entre :min y :max elementos.',
        'file' => 'El campo :attribute debe pesar entre :min y :max kilobytes.',
        'numeric' => 'El campo :attribute debe estar entre :min y :max.',
        'string' => 'El campo :attribute debe tener entre :min y :max caracteres.',
    ],
    'boolean' => 'El campo :attribute debe ser verdadero o falso.',
    'can' => 'El campo :attribute tiene un valor no permitido.',
    'confirmed' => 'La confirmación del campo :attribute no coincide.',
    'contains' => 'Al campo :attribute le falta un valor obligatorio.',
    'current_password' => 'La contraseña es incorrecta.',
    'date' => 'El campo :attribute debe ser una fecha válida.',
    'date_equals' => 'El campo :attribute debe ser la fecha :date.',
    'date_format' => 'El campo :attribute debe tener el formato :format.',
    'decimal' => 'El campo :attribute debe tener :decimal decimales.',
    'declined' => 'El campo :attribute debe ser rechazado.',
    'declined_if' => 'El campo :attribute debe ser rechazado cuando :other es :value.',
    'different' => 'Los campos :attribute y :other deben ser diferentes.',
    'digits' => 'El campo :attribute debe tener :digits dígitos.',
    'digits_between' => 'El campo :attribute debe tener entre :min y :max dígitos.',
    'dimensions' => 'Las dimensiones de la imagen del campo :attribute no son válidas.',
    'distinct' => 'El campo :attribute tiene un valor repetido.',
    'doesnt_contain' => 'El campo :attribute no puede contener ninguno de estos valores: :values.',
    'doesnt_end_with' => 'El campo :attribute no puede terminar con ninguno de estos valores: :values.',
    'doesnt_start_with' => 'El campo :attribute no puede empezar con ninguno de estos valores: :values.',
    'email' => 'El campo :attribute debe ser un correo electrónico válido.',
    'encoding' => 'El campo :attribute debe estar codificado en :encoding.',
    'ends_with' => 'El campo :attribute debe terminar con uno de estos valores: :values.',
    'enum' => 'El valor del campo :attribute no es válido.',
    'exists' => 'No se encontró el valor del campo :attribute.',
    'extensions' => 'El campo :attribute debe tener una de estas extensiones: :values.',
    'file' => 'El campo :attribute debe ser un archivo.',
    'filled' => 'El campo :attribute no puede estar vacío.',
    'gt' => [
        'array' => 'El campo :attribute debe tener más de :value elementos.',
        'file' => 'El campo :attribute debe pesar más de :value kilobytes.',
        'numeric' => 'El campo :attribute debe ser mayor que :value.',
        'string' => 'El campo :attribute debe tener más de :value caracteres.',
    ],
    'gte' => [
        'array' => 'El campo :attribute debe tener :value elementos o más.',
        'file' => 'El campo :attribute debe pesar :value kilobytes o más.',
        'numeric' => 'El campo :attribute debe ser mayor o igual que :value.',
        'string' => 'El campo :attribute debe tener :value caracteres o más.',
    ],
    'hex_color' => 'El campo :attribute debe ser un color hexadecimal válido.',
    'image' => 'El campo :attribute debe ser una imagen.',
    'in' => 'El valor del campo :attribute no es válido.',
    'in_array' => 'El campo :attribute debe estar en :other.',
    'in_array_keys' => 'El campo :attribute debe contener al menos una de estas claves: :values.',
    'integer' => 'El campo :attribute debe ser un número entero.',
    'ip' => 'El campo :attribute debe ser una dirección IP válida.',
    'ipv4' => 'El campo :attribute debe ser una dirección IPv4 válida.',
    'ipv6' => 'El campo :attribute debe ser una dirección IPv6 válida.',
    'json' => 'El campo :attribute debe ser un texto JSON válido.',
    'list' => 'El campo :attribute debe ser una lista.',
    'lowercase' => 'El campo :attribute debe estar en minúsculas.',
    'lt' => [
        'array' => 'El campo :attribute debe tener menos de :value elementos.',
        'file' => 'El campo :attribute debe pesar menos de :value kilobytes.',
        'numeric' => 'El campo :attribute debe ser menor que :value.',
        'string' => 'El campo :attribute debe tener menos de :value caracteres.',
    ],
    'lte' => [
        'array' => 'El campo :attribute no debe tener más de :value elementos.',
        'file' => 'El campo :attribute debe pesar :value kilobytes o menos.',
        'numeric' => 'El campo :attribute debe ser menor o igual que :value.',
        'string' => 'El campo :attribute debe tener :value caracteres o menos.',
    ],
    'mac_address' => 'El campo :attribute debe ser una dirección MAC válida.',
    'max' => [
        'array' => 'El campo :attribute no debe tener más de :max elementos.',
        'file' => 'El campo :attribute no debe pesar más de :max kilobytes.',
        'numeric' => 'El campo :attribute no debe ser mayor que :max.',
        'string' => 'El campo :attribute no debe tener más de :max caracteres.',
    ],
    'max_digits' => 'El campo :attribute no debe tener más de :max dígitos.',
    'mimes' => 'El campo :attribute debe ser un archivo de tipo: :values.',
    'mimetypes' => 'El campo :attribute debe ser un archivo de tipo: :values.',
    'min' => [
        'array' => 'El campo :attribute debe tener al menos :min elementos.',
        'file' => 'El campo :attribute debe pesar al menos :min kilobytes.',
        'numeric' => 'El campo :attribute debe ser al menos :min.',
        'string' => 'El campo :attribute debe tener al menos :min caracteres.',
    ],
    'min_digits' => 'El campo :attribute debe tener al menos :min dígitos.',
    'missing' => 'El campo :attribute no debe enviarse.',
    'missing_if' => 'El campo :attribute no debe enviarse cuando :other es :value.',
    'missing_unless' => 'El campo :attribute no debe enviarse a menos que :other sea :value.',
    'missing_with' => 'El campo :attribute no debe enviarse cuando se envía :values.',
    'missing_with_all' => 'El campo :attribute no debe enviarse cuando se envían :values.',
    'multiple_of' => 'El campo :attribute debe ser múltiplo de :value.',
    'not_in' => 'El valor del campo :attribute no es válido.',
    'not_regex' => 'El formato del campo :attribute no es válido.',
    'numeric' => 'El campo :attribute debe ser un número.',
    'password' => [
        'letters' => 'El campo :attribute debe contener al menos una letra.',
        'mixed' => 'El campo :attribute debe contener al menos una mayúscula y una minúscula.',
        'numbers' => 'El campo :attribute debe contener al menos un número.',
        'symbols' => 'El campo :attribute debe contener al menos un símbolo.',
        'uncompromised' => 'Este valor del campo :attribute apareció en una filtración de datos. Elige otro.',
    ],
    'present' => 'El campo :attribute debe enviarse.',
    'present_if' => 'El campo :attribute debe enviarse cuando :other es :value.',
    'present_unless' => 'El campo :attribute debe enviarse a menos que :other sea :value.',
    'present_with' => 'El campo :attribute debe enviarse cuando se envía :values.',
    'present_with_all' => 'El campo :attribute debe enviarse cuando se envían :values.',
    'prohibited' => 'El campo :attribute no está permitido.',
    'prohibited_if' => 'El campo :attribute no está permitido cuando :other es :value.',
    'prohibited_if_accepted' => 'El campo :attribute no está permitido cuando se acepta :other.',
    'prohibited_if_declined' => 'El campo :attribute no está permitido cuando se rechaza :other.',
    'prohibited_unless' => 'El campo :attribute no está permitido a menos que :other esté en :values.',
    'prohibits' => 'El campo :attribute no permite enviar :other.',
    'regex' => 'El formato del campo :attribute no es válido.',
    'required' => 'El campo :attribute es obligatorio.',
    'required_array_keys' => 'El campo :attribute debe contener valores para: :values.',
    'required_if' => 'El campo :attribute es obligatorio cuando :other es :value.',
    'required_if_accepted' => 'El campo :attribute es obligatorio cuando se acepta :other.',
    'required_if_declined' => 'El campo :attribute es obligatorio cuando se rechaza :other.',
    'required_unless' => 'El campo :attribute es obligatorio a menos que :other esté en :values.',
    'required_with' => 'El campo :attribute es obligatorio cuando se envía :values.',
    'required_with_all' => 'El campo :attribute es obligatorio cuando se envían :values.',
    'required_without' => 'El campo :attribute es obligatorio cuando no se envía :values.',
    'required_without_all' => 'El campo :attribute es obligatorio cuando no se envía ninguno de :values.',
    'same' => 'Los campos :attribute y :other deben coincidir.',
    'size' => [
        'array' => 'El campo :attribute debe tener :size elementos.',
        'file' => 'El campo :attribute debe pesar :size kilobytes.',
        'numeric' => 'El campo :attribute debe ser :size.',
        'string' => 'El campo :attribute debe tener :size caracteres.',
    ],
    'starts_with' => 'El campo :attribute debe empezar con uno de estos valores: :values.',
    'string' => 'El campo :attribute debe ser texto.',
    'timezone' => 'El campo :attribute debe ser una zona horaria válida.',
    'unique' => 'El valor del campo :attribute ya está en uso.',
    'uploaded' => 'No se pudo subir el campo :attribute.',
    'uppercase' => 'El campo :attribute debe estar en mayúsculas.',
    'url' => 'El campo :attribute debe ser una URL válida.',
    'ulid' => 'El campo :attribute debe ser un ULID válido.',
    'uuid' => 'El campo :attribute debe ser un UUID válido.',

    /*
    |--------------------------------------------------------------------------
    | Mensajes para un campo y una regla
    |--------------------------------------------------------------------------
    |
    | Clearer wording where the general message reads awkwardly, keyed
    | "field.rule". They apply to every endpoint with that field.
    |
    */

    'custom' => [
        'email' => [
            'email' => 'Escribe un correo electrónico válido.',
            'unique' => 'Ya hay una cuenta con este correo electrónico.',
        ],
        'password' => [
            'min' => 'La contraseña debe tener al menos :min caracteres.',
            'different' => 'La contraseña nueva debe ser distinta de la actual.',
        ],
        'c_password' => [
            'same' => 'Las contraseñas no coinciden.',
        ],
        'birth_date' => [
            'before_or_equal' => 'La fecha de nacimiento no puede ser futura.',
        ],
        'url_profile_picture' => [
            'url' => 'La foto de perfil debe ser un enlace que empiece con https://.',
        ],
        'whatsapp_number' => [
            'digits' => 'Escribe el número de WhatsApp a 10 dígitos.',
        ],
        'instagram_url' => [
            'url' => 'Escribe el enlace a tu perfil de Instagram, como https://www.instagram.com/tu_usuario.',
            'regex' => 'Escribe el enlace a tu perfil de Instagram, como https://www.instagram.com/tu_usuario.',
        ],
        'tiktok_url' => [
            'url' => 'Escribe el enlace a tu perfil de TikTok, como https://www.tiktok.com/@tu_usuario.',
            'regex' => 'Escribe el enlace a tu perfil de TikTok, como https://www.tiktok.com/@tu_usuario.',
        ],
        'team_logo' => [
            'url' => 'El logotipo del equipo debe ser un enlace que empiece con https://.',
        ],
        'rules_url' => [
            'url' => 'El reglamento debe ser un enlace que empiece con https://.',
        ],
    ],

    /*
    |--------------------------------------------------------------------------
    | Nombres de los campos
    |--------------------------------------------------------------------------
    |
    | How each field the API validates is named in messages, so people read
    | "El campo fecha de nacimiento" rather than "birth_date".
    |
    */

    'attributes' => [
        // Accounts
        'name' => 'nombre',
        'email' => 'correo electrónico',
        'password' => 'contraseña',
        'c_password' => 'confirmación de contraseña',
        'current_password' => 'contraseña actual',
        'device_id' => 'dispositivo',
        'token' => 'código del enlace',

        // Profiles
        'first_name' => 'nombre',
        'last_name' => 'apellidos',
        'birth_date' => 'fecha de nacimiento',
        'bloodtype' => 'tipo de sangre',
        'phone' => 'teléfono',
        'gender' => 'género',
        'country' => 'país',
        'state' => 'estado',
        'about_me' => 'acerca de mí',
        'url_profile_picture' => 'foto de perfil',
        'whatsapp_number' => 'número de WhatsApp',
        'instagram_url' => 'enlace de Instagram',
        'tiktok_url' => 'enlace de TikTok',

        // Teams
        'team_name' => 'nombre del equipo',
        'foundation_date' => 'fecha de fundación',
        'team_logo' => 'logotipo del equipo',
        'brochure' => 'folleto',
        'team_id' => 'equipo',
        'user_id' => 'usuario',

        // Leagues
        'league_name' => 'nombre de la liga',
        'address' => 'dirección',
        'latitude' => 'latitud',
        'longitude' => 'longitud',
        'timezone' => 'zona horaria',

        // Tournaments
        'tournament_name' => 'nombre del torneo',
        'description' => 'descripción',
        'rules_url' => 'enlace del reglamento',
        'start_date' => 'fecha de inicio',
        'format' => 'formato',
        'branch' => 'rama',
        'group_count' => 'número de grupos',
        'group_number' => 'grupo',
        'yellow_card_limit' => 'amarillas para suspender',

        // Fixtures
        'match_date' => 'día',
        'match_time' => 'hora',
        'field_name' => 'cancha',
        'home_score' => 'goles del local',
        'away_score' => 'goles del visitante',
        'home_penalties' => 'penales del local',
        'away_penalties' => 'penales del visitante',
        'no_show_team_id' => 'equipo que no se presentó',
        'teams' => 'número de equipos',
        'legs' => 'partidos por serie',
        'final_legs' => 'partidos de la final',
        'third_place' => 'partido por el tercer lugar',
        'players' => 'jugadores',
        'players.*.team_id' => 'equipo',
        'players.*.user_id' => 'jugador',
        'players.*.yellow_cards' => 'tarjetas amarillas',
        'players.*.red_card' => 'tarjeta roja',
        'sport' => 'deporte',
    ],

];
