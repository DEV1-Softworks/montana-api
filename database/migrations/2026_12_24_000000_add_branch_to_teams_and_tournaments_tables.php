<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // App\Enums\Branch. Null for the ones made before there was such a
        // thing: nobody said who plays in them.
        Schema::table('teams', function (Blueprint $table) {
            $table->unsignedTinyInteger('branch')->nullable()->after('sport');
        });

        Schema::table('tournaments', function (Blueprint $table) {
            $table->unsignedTinyInteger('branch')->nullable()->after('sport');
        });
    }

    public function down(): void
    {
        Schema::table('teams', function (Blueprint $table) {
            $table->dropColumn('branch');
        });

        Schema::table('tournaments', function (Blueprint $table) {
            $table->dropColumn('branch');
        });
    }
};
