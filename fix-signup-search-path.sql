-- O gatilho de novo usuário inseria em "families" sem schema.
-- No cadastro, o Auth roda com search_path que não inclui public,
-- então a conta falhava com: relation "families" does not exist.
-- Aplicado no projeto uftjltanaiqvdatekroc em 2026-12-31.

CREATE OR REPLACE FUNCTION public.create_default_family_for_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    new_family_id UUID;
BEGIN
    new_family_id := gen_random_uuid();

    INSERT INTO public.families (id, name, owner_id)
    VALUES (new_family_id, 'Minha Família', NEW.id);

    INSERT INTO public.family_members (family_id, user_id, role)
    VALUES (new_family_id, NEW.id, 'owner');

    RETURN NEW;
END;
$$;
