#pragma once

#include "Dom/JsonObject.h"
#include "StudioGeometry.h"

// A failed parse never partially updates the live scene.
bool ParseStudioScene(const TSharedPtr<FJsonObject>& Root, FStudioParams& Out, FString& Error);
