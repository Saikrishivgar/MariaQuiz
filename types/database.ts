export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type UserRole = "teacher" | "student";

export type GameSessionStatus = "lobby" | "active" | "paused" | "completed";

export type QuestionType = "multiple_choice" | "true_false";

export type GameMode = "individual" | "team";

export type SessionType = "live_competition" | "exam";

export type QuestionPhase =
  | "waiting"
  | "question_open"
  | "question_closed"
  | "leaderboard"
  | "completed";

export interface QuestionOption {
  readonly id: string;
  readonly text: string;
}

/**
 * Sanitized question projection safe for student/browser delivery.
 * Strictly omits `correct_option_id` and `explanation`.
 */
export interface SanitizedQuestion {
  readonly question_id: string;
  readonly quiz_id: string;
  readonly order_index: number;
  readonly question_type: QuestionType;
  readonly question_text: string;
  readonly media_url: string | null;
  readonly options: readonly QuestionOption[];
  readonly time_limit_seconds: number;
  readonly points: number;
}

/**
 * Complete Supabase PostgreSQL Database Type Contracts (Phase 3 Architecture).
 * Covers all 10 core tables, relationships, RPC functions, and enums.
 */
export type Database = {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string;
          email: string;
          full_name: string | null;
          role: UserRole;
          institution: string | null;
          avatar_url: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          email: string;
          full_name?: string | null;
          role?: UserRole;
          institution?: string | null;
          avatar_url?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          full_name?: string | null;
          role?: UserRole;
          institution?: string | null;
          avatar_url?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      classrooms: {
        Row: {
          id: string;
          teacher_id: string;
          name: string;
          subject: string | null;
          grade_level: string | null;
          description: string | null;
          join_code: string;
          is_archived: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          teacher_id: string;
          name: string;
          subject?: string | null;
          grade_level?: string | null;
          description?: string | null;
          join_code: string;
          is_archived?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          name?: string;
          subject?: string | null;
          grade_level?: string | null;
          description?: string | null;
          join_code?: string;
          is_archived?: boolean;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "classrooms_teacher_id_fkey";
            columns: ["teacher_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      quizzes: {
        Row: {
          id: string;
          teacher_id: string;
          classroom_id: string | null;
          title: string;
          description: string | null;
          category: string | null;
          is_published: boolean;
          shuffle_questions: boolean;
          shuffle_options: boolean;
          default_time_limit_seconds: number;
          default_points: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          teacher_id: string;
          classroom_id?: string | null;
          title: string;
          description?: string | null;
          category?: string | null;
          is_published?: boolean;
          shuffle_questions?: boolean;
          shuffle_options?: boolean;
          default_time_limit_seconds?: number;
          default_points?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          classroom_id?: string | null;
          title?: string;
          description?: string | null;
          category?: string | null;
          is_published?: boolean;
          shuffle_questions?: boolean;
          shuffle_options?: boolean;
          default_time_limit_seconds?: number;
          default_points?: number;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "quizzes_teacher_id_fkey";
            columns: ["teacher_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "quizzes_classroom_id_fkey";
            columns: ["classroom_id"];
            isOneToOne: false;
            referencedRelation: "classrooms";
            referencedColumns: ["id"];
          },
        ];
      };
      questions: {
        Row: {
          id: string;
          quiz_id: string;
          order_index: number;
          question_type: QuestionType;
          question_text: string;
          media_url: string | null;
          options: Json;
          correct_option_id: string;
          explanation: string | null;
          time_limit_seconds: number;
          points: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          quiz_id: string;
          order_index: number;
          question_type?: QuestionType;
          question_text: string;
          media_url?: string | null;
          options?: Json;
          correct_option_id: string;
          explanation?: string | null;
          time_limit_seconds?: number;
          points?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          order_index?: number;
          question_type?: QuestionType;
          question_text?: string;
          media_url?: string | null;
          options?: Json;
          correct_option_id?: string;
          explanation?: string | null;
          time_limit_seconds?: number;
          points?: number;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "questions_quiz_id_fkey";
            columns: ["quiz_id"];
            isOneToOne: false;
            referencedRelation: "quizzes";
            referencedColumns: ["id"];
          },
        ];
      };
      game_sessions: {
        Row: {
          id: string;
          quiz_id: string;
          classroom_id: string | null;
          host_teacher_id: string;
          game_pin: string;
          session_type: SessionType;
          mode: GameMode;
          status: GameSessionStatus;
          question_phase: QuestionPhase;
          current_question_index: number;
          question_time_limit_override_seconds: number | null;
          speed_bonus_enabled: boolean;
          exam_duration_seconds: number;
          question_started_at: string | null;
          question_deadline_at: string | null;
          exam_deadline_at: string | null;
          allow_late_join: boolean;
          state_version?: number;
          started_at: string | null;
          ended_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          quiz_id: string;
          classroom_id?: string | null;
          host_teacher_id: string;
          game_pin: string;
          session_type?: SessionType;
          mode?: GameMode;
          status?: GameSessionStatus;
          question_phase?: QuestionPhase;
          current_question_index?: number;
          question_time_limit_override_seconds?: number | null;
          speed_bonus_enabled?: boolean;
          exam_duration_seconds?: number;
          question_started_at?: string | null;
          question_deadline_at?: string | null;
          exam_deadline_at?: string | null;
          allow_late_join?: boolean;
          state_version?: number;
          started_at?: string | null;
          ended_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          classroom_id?: string | null;
          session_type?: SessionType;
          mode?: GameMode;
          status?: GameSessionStatus;
          question_phase?: QuestionPhase;
          current_question_index?: number;
          question_time_limit_override_seconds?: number | null;
          speed_bonus_enabled?: boolean;
          exam_duration_seconds?: number;
          question_started_at?: string | null;
          question_deadline_at?: string | null;
          exam_deadline_at?: string | null;
          allow_late_join?: boolean;
          state_version?: number;
          started_at?: string | null;
          ended_at?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "game_sessions_quiz_id_fkey";
            columns: ["quiz_id"];
            isOneToOne: false;
            referencedRelation: "quizzes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "game_sessions_classroom_id_fkey";
            columns: ["classroom_id"];
            isOneToOne: false;
            referencedRelation: "classrooms";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "game_sessions_host_teacher_id_fkey";
            columns: ["host_teacher_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      game_participants: {
        Row: {
          id: string;
          session_id: string;
          nickname: string;
          session_token_hash: string;
          score: number;
          streak: number;
          correct_count: number;
          is_connected: boolean;
          has_submitted_exam: boolean;
          submitted_exam_at: string | null;
          joined_at: string;
          last_seen_at: string;
        };
        Insert: {
          id?: string;
          session_id: string;
          nickname: string;
          session_token_hash: string;
          score?: number;
          streak?: number;
          correct_count?: number;
          is_connected?: boolean;
          has_submitted_exam?: boolean;
          submitted_exam_at?: string | null;
          joined_at?: string;
          last_seen_at?: string;
        };
        Update: {
          nickname?: string;
          score?: number;
          streak?: number;
          correct_count?: number;
          is_connected?: boolean;
          has_submitted_exam?: boolean;
          submitted_exam_at?: string | null;
          last_seen_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "game_participants_session_id_fkey";
            columns: ["session_id"];
            isOneToOne: false;
            referencedRelation: "game_sessions";
            referencedColumns: ["id"];
          },
        ];
      };
      teams: {
        Row: {
          id: string;
          session_id: string;
          name: string;
          color_hex: string;
          total_score: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          session_id: string;
          name: string;
          color_hex?: string;
          total_score?: number;
          created_at?: string;
        };
        Update: {
          name?: string;
          color_hex?: string;
          total_score?: number;
        };
        Relationships: [
          {
            foreignKeyName: "teams_session_id_fkey";
            columns: ["session_id"];
            isOneToOne: false;
            referencedRelation: "game_sessions";
            referencedColumns: ["id"];
          },
        ];
      };
      team_members: {
        Row: {
          id: string;
          team_id: string;
          participant_id: string;
          session_id: string;
          joined_at: string;
        };
        Insert: {
          id?: string;
          team_id: string;
          participant_id: string;
          session_id: string;
          joined_at?: string;
        };
        Update: {
          team_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "team_members_team_id_fkey";
            columns: ["team_id"];
            isOneToOne: false;
            referencedRelation: "teams";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "team_members_participant_id_fkey";
            columns: ["participant_id"];
            isOneToOne: false;
            referencedRelation: "game_participants";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "team_members_session_id_fkey";
            columns: ["session_id"];
            isOneToOne: false;
            referencedRelation: "game_sessions";
            referencedColumns: ["id"];
          },
        ];
      };
      answers: {
        Row: {
          id: string;
          session_id: string;
          participant_id: string;
          question_id: string;
          selected_option_id: string;
          is_correct: boolean;
          response_time_ms: number;
          points_awarded: number;
          submitted_at: string;
        };
        Insert: {
          id?: string;
          session_id: string;
          participant_id: string;
          question_id: string;
          selected_option_id: string;
          is_correct: boolean;
          response_time_ms: number;
          points_awarded?: number;
          submitted_at?: string;
        };
        Update: {
          is_correct?: boolean;
          points_awarded?: number;
        };
        Relationships: [
          {
            foreignKeyName: "answers_session_id_fkey";
            columns: ["session_id"];
            isOneToOne: false;
            referencedRelation: "game_sessions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "answers_participant_id_fkey";
            columns: ["participant_id"];
            isOneToOne: false;
            referencedRelation: "game_participants";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "answers_question_id_fkey";
            columns: ["question_id"];
            isOneToOne: false;
            referencedRelation: "questions";
            referencedColumns: ["id"];
          },
        ];
      };
      achievements: {
        Row: {
          id: string;
          session_id: string;
          participant_id: string;
          code: string;
          title: string;
          description: string | null;
          awarded_at: string;
        };
        Insert: {
          id?: string;
          session_id: string;
          participant_id: string;
          code: string;
          title: string;
          description?: string | null;
          awarded_at?: string;
        };
        Update: {
          title?: string;
          description?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "achievements_session_id_fkey";
            columns: ["session_id"];
            isOneToOne: false;
            referencedRelation: "game_sessions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "achievements_participant_id_fkey";
            columns: ["participant_id"];
            isOneToOne: false;
            referencedRelation: "game_participants";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      get_active_session_question: {
        Args: {
          p_session_id: string;
        };
        Returns: {
          question_id: string;
          quiz_id: string;
          order_index: number;
          question_type: QuestionType;
          question_text: string;
          media_url: string | null;
          options: Json;
          time_limit_seconds: number;
          points: number;
        }[];
      };
      submit_participant_answer: {
        Args: {
          p_session_id: string;
          p_participant_id: string;
          p_token_hash: string;
          p_question_id: string;
          p_selected_option_id: string;
          p_response_time_ms: number;
        };
        Returns: {
          answer_id: string;
          is_correct: boolean;
          points_awarded: number;
          new_total_score: number;
          new_streak: number;
        }[];
      };
      register_student_participant: {
        Args: {
          p_game_pin: string;
          p_nickname: string;
          p_token_hash: string;
        };
        Returns: {
          participant_id: string;
          session_id: string;
          game_pin: string;
          nickname: string;
          joined_at: string;
        }[];
      };
      verify_student_participant_token: {
        Args: {
          p_session_id: string;
          p_participant_id: string;
          p_token_hash: string;
        };
        Returns: {
          participant_id: string;
          session_id: string;
          nickname: string;
          score: number;
          streak: number;
          correct_count: number;
          has_submitted_exam: boolean;
          submitted_exam_at: string | null;
          joined_at: string;
        }[];
      };
      save_exam_draft_answer: {
        Args: {
          p_session_id: string;
          p_participant_id: string;
          p_token_hash: string;
          p_question_id: string;
          p_selected_option_id: string;
        };
        Returns: {
          question_id: string;
          selected_option_id: string;
          saved_at: string;
        }[];
      };
      submit_exam_session: {
        Args: {
          p_session_id: string;
          p_participant_id: string;
          p_token_hash: string;
          p_answers?: Json;
        };
        Returns: {
          participant_id: string;
          total_score: number;
          max_possible_score: number;
          correct_count: number;
          total_questions: number;
          submitted_at: string;
        }[];
      };
      get_student_exam_questions: {
        Args: {
          p_session_id: string;
          p_participant_id: string;
          p_token_hash: string;
        };
        Returns: {
          question_id: string;
          quiz_id: string;
          order_index: number;
          question_type: QuestionType;
          question_text: string;
          media_url: string | null;
          options: Json;
          time_limit_seconds: number;
          points: number;
          saved_selected_option_id: string | null;
        }[];
      };
      get_closed_question_reveal: {
        Args: {
          p_session_id: string;
        };
        Returns: {
          question_id: string;
          order_index: number;
          correct_option_id: string;
          explanation: string | null;
          option_counts: Json;
        }[];
      };
      get_public_session_overview: {
        Args: {
          p_session_id: string;
        };
        Returns: {
          session_id: string;
          quiz_id: string;
          quiz_title: string;
          total_questions: number;
          game_pin: string;
          session_type: SessionType;
          mode: GameMode;
          status: GameSessionStatus;
          question_phase: QuestionPhase;
          current_question_index: number;
          question_time_limit_override_seconds: number | null;
          speed_bonus_enabled: boolean;
          exam_duration_seconds: number;
          question_started_at: string | null;
          question_deadline_at: string | null;
          exam_deadline_at: string | null;
          allow_late_join: boolean;
          started_at: string | null;
          ended_at: string | null;
        }[];
      };
      get_student_current_question_submission: {
        Args: {
          p_session_id: string;
          p_participant_id: string;
          p_token_hash: string;
        };
        Returns: {
          question_id: string;
          selected_option_id: string;
          is_correct: boolean | null;
          points_awarded: number | null;
        }[];
      };
      finalize_exam_session_participants: {
        Args: {
          p_session_id: string;
          p_host_teacher_id: string;
        };
        Returns: number;
      };
    };
    Enums: {
      user_role: UserRole;
      game_session_status: GameSessionStatus;
      question_type: QuestionType;
      game_mode: GameMode;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};
