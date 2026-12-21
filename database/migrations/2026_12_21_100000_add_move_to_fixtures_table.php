<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('fixtures', function (Blueprint $table) {
            // When the match was last moved, and the day, time and field it
            // had until then: what its teams are told. All null in a match
            // that is where it always was, as the ones so far are taken to be.
            $table->timestamp('moved_at')->nullable()->after('field_name');
            $table->date('moved_from_date')->nullable()->after('moved_at');
            $table->time('moved_from_time')->nullable()->after('moved_from_date');
            $table->string('moved_from_field')->nullable()->after('moved_from_time');
        });
    }

    public function down(): void
    {
        Schema::table('fixtures', function (Blueprint $table) {
            $table->dropColumn(['moved_at', 'moved_from_date', 'moved_from_time', 'moved_from_field']);
        });
    }
};
